import {
  analyzeCreativeDiversity,
  creativeSimilarity,
  type DiversityReport,
} from './creative-diversity';
import type { OptimizeCreativeInput, TrackingSignals } from './types';

export type AndromedaPillarId = 'diversity' | 'signals' | 'delivery' | 'freshness';

export type AndromedaCheck = {
  id: string;
  pillar: AndromedaPillarId;
  title: string;
  status: 'pass' | 'warn' | 'fail';
  score: number;
  evidence: string;
  recommendation?: string;
  /** When true, blocks Meta create/launch until fixed. */
  blocksLaunch?: boolean;
};

export type AndromedaPlacements = {
  reels?: boolean;
  stories?: boolean;
  fb_feed?: boolean;
  ig_feed?: boolean;
};

export type AndromedaReadinessInput = {
  /** account = Optimize hub; launch = pre-publish gate on selected creatives */
  mode: 'account' | 'launch';
  creatives: OptimizeCreativeInput[];
  tracking?: TrackingSignals | null;
  objective?: string | null;
  interestCount?: number;
  placements?: AndromedaPlacements | null;
  hasPixel?: boolean;
  readyThreshold?: number;
};

export type AndromedaReadinessReport = {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  ready: boolean;
  /** False when any check has blocksLaunch (launch mode). Account mode always true. */
  canLaunch: boolean;
  hardBlockers: string[];
  softWarnings: string[];
  pillars: Record<AndromedaPillarId, { score: number; weight: number }>;
  checks: AndromedaCheck[];
  recommendations: string[];
  diversity: DiversityReport;
  summary: string;
};

export const ANDROMEDA_PILLAR_WEIGHTS: Record<AndromedaPillarId, number> = {
  diversity: 0.4,
  signals: 0.25,
  delivery: 0.2,
  freshness: 0.15,
};

const DEFAULT_READY = 55;

function gradeFrom(score: number): AndromedaReadinessReport['grade'] {
  if (score >= 90) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Map ad-format strings into Andromeda-friendly buckets. */
export function normalizeAndromedaFormat(format?: string | null): string {
  const f = String(format || '').toLowerCase();
  if (!f) return 'single_image';
  if (f.includes('carousel')) return 'carousel';
  if (f === 'stories' || f.includes('story')) return 'stories';
  if (f === 'video' || f.includes('reel') || f.includes('ugc')) return 'video';
  if (f.includes('collection')) return 'collection';
  return f.replace(/\s+/g, '_') || 'single_image';
}

/** Build OptimizeCreativeInput rows from launch-selected ads. */
export function creativesFromLaunchAds(
  ads: Array<{
    id: string;
    headline?: string | null;
    copy_text?: string | null;
    ad_format?: string | null;
    status?: string | null;
  }>
): OptimizeCreativeInput[] {
  return ads.map((ad, i) => ({
    id: ad.id,
    name: ad.headline || `Creative ${i + 1}`,
    format: normalizeAndromedaFormat(ad.ad_format),
    headline: ad.headline || '',
    primaryText: ad.copy_text || '',
    spend: 0,
    ctr: 0,
    cpa: null,
    frequency: 0,
    conceptCluster: undefined,
  }));
}

function scoreDiversityPillar(
  diversity: DiversityReport,
  creatives: OptimizeCreativeInput[],
  mode: 'account' | 'launch'
): { score: number; checks: AndromedaCheck[] } {
  const checks: AndromedaCheck[] = [];
  const n = creatives.length;

  // Format mix
  if (n === 0) {
    checks.push({
      id: 'andromeda_formats',
      pillar: 'diversity',
      title: 'Format mix',
      status: 'fail',
      score: 0,
      evidence: 'No creatives selected',
      recommendation: 'Select approved creatives before launch.',
      blocksLaunch: mode === 'launch',
    });
  } else if (diversity.formatCount >= 3) {
    checks.push({
      id: 'andromeda_formats',
      pillar: 'diversity',
      title: 'Format mix',
      status: 'pass',
      score: 100,
      evidence: `${diversity.formatCount} formats: ${diversity.formats.join(', ')}`,
    });
  } else if (diversity.formatCount >= 2) {
    checks.push({
      id: 'andromeda_formats',
      pillar: 'diversity',
      title: 'Format mix',
      status: 'warn',
      score: 70,
      evidence: `${diversity.formatCount} formats — Andromeda prefers Feed + Stories/Reels + Carousel`,
      recommendation: 'Add a third format (Stories/Reels video or Carousel).',
    });
  } else {
    checks.push({
      id: 'andromeda_formats',
      pillar: 'diversity',
      title: 'Format mix',
      status: n >= 2 ? 'warn' : 'warn',
      score: n >= 2 ? 35 : 50,
      evidence:
        n === 1
          ? 'Single format — fine for a smoke test; expand for Andromeda matching'
          : `Only ${diversity.formatCount || 1} format across ${n} ads`,
      recommendation: 'Mix Feed image, Carousel, and 9:16 Stories/Reels.',
    });
  }

  // Distinct concepts
  if (n >= 3 && diversity.conceptCount < 2) {
    checks.push({
      id: 'andromeda_concepts',
      pillar: 'diversity',
      title: 'Distinct concepts',
      status: 'fail',
      score: 15,
      evidence: `${n} creatives but only ${diversity.conceptCount} concept angle`,
      recommendation:
        'Andromeda scores each ad alone — launch different hooks (offer, UGC, lifestyle), not copy tweaks.',
      blocksLaunch: mode === 'launch',
    });
  } else if (diversity.conceptCount >= 3) {
    checks.push({
      id: 'andromeda_concepts',
      pillar: 'diversity',
      title: 'Distinct concepts',
      status: 'pass',
      score: 100,
      evidence: `${diversity.conceptCount} concept angles`,
    });
  } else if (diversity.conceptCount >= 2) {
    checks.push({
      id: 'andromeda_concepts',
      pillar: 'diversity',
      title: 'Distinct concepts',
      status: 'pass',
      score: 80,
      evidence: `${diversity.conceptCount} concept angles`,
    });
  } else {
    checks.push({
      id: 'andromeda_concepts',
      pillar: 'diversity',
      title: 'Distinct concepts',
      status: 'warn',
      score: n <= 1 ? 55 : 40,
      evidence:
        n <= 1
          ? 'One creative — add 2+ distinct angles for retrieval coverage'
          : 'Creatives share one concept cluster',
      recommendation: 'Generate a creative pack with offer / social proof / lifestyle angles.',
    });
  }

  // Near-duplicates (Entity-ID proxy)
  let highSimPairs = 0;
  for (let i = 0; i < creatives.length; i++) {
    for (let j = i + 1; j < creatives.length; j++) {
      if (creativeSimilarity(creatives[i], creatives[j]) >= 0.65) highSimPairs += 1;
    }
  }
  const nearDupCount = Math.max(diversity.nearDuplicateGroups.length, highSimPairs > 0 ? 1 : 0);

  if (n >= 2 && (diversity.nearDuplicateGroups.length > 0 || highSimPairs > 0)) {
    checks.push({
      id: 'andromeda_near_dupes',
      pillar: 'diversity',
      title: 'Near-duplicate creatives',
      status: 'fail',
      score: 10,
      evidence: `${nearDupCount} near-duplicate group(s) — Meta Andromeda suppresses similar Entity-IDs`,
      recommendation: 'Remove lookalike copy/visuals; keep one winner per concept.',
      blocksLaunch: mode === 'launch',
    });
  } else {
    checks.push({
      id: 'andromeda_near_dupes',
      pillar: 'diversity',
      title: 'Near-duplicate creatives',
      status: 'pass',
      score: 100,
      evidence: n < 2 ? 'N/A (need 2+ creatives to compare)' : 'No near-duplicates detected',
    });
  }

  const score = clamp(
    checks.reduce((s, c) => s + c.score, 0) / Math.max(1, checks.length)
  );
  return { score, checks };
}

function scoreSignalsPillar(
  tracking: TrackingSignals | null | undefined,
  opts: { hasPixel?: boolean; objective?: string | null; mode: 'account' | 'launch' }
): { score: number; checks: AndromedaCheck[] } {
  const checks: AndromedaCheck[] = [];
  const pixelOk =
    tracking?.pixelConnected === true || opts.hasPixel === true;
  const isSales = opts.objective === 'OUTCOME_SALES' || !opts.objective;

  if (pixelOk) {
    checks.push({
      id: 'andromeda_pixel',
      pillar: 'signals',
      title: 'Purchase pixel',
      status: 'pass',
      score: 100,
      evidence: tracking?.pixelId ? `Pixel ${tracking.pixelId}` : 'Pixel linked',
    });
  } else {
    checks.push({
      id: 'andromeda_pixel',
      pillar: 'signals',
      title: 'Purchase pixel',
      status: isSales ? 'fail' : 'warn',
      score: 0,
      evidence: 'No Meta Pixel — Andromeda cannot learn from purchases',
      recommendation: 'Connect Pixel and optimize Sales for Purchase.',
      // Pixel hard-fail already handled in campaign-validation for Sales;
      // only soft-block here to avoid double-blocking messages.
      blocksLaunch: false,
    });
  }

  if (opts.mode === 'account' || tracking) {
    if (tracking?.capiEnabled) {
      checks.push({
        id: 'andromeda_capi',
        pillar: 'signals',
        title: 'Conversions API',
        status: 'pass',
        score: 100,
        evidence: 'CAPI enabled — cleaner purchase signals for retrieval experts',
      });
    } else {
      checks.push({
        id: 'andromeda_capi',
        pillar: 'signals',
        title: 'Conversions API',
        status: 'warn',
        score: 40,
        evidence: 'CAPI off or unknown — iOS gaps starve Andromeda matching',
        recommendation: 'Enable Shopify → Meta CAPI (target EMQ ≥ 8).',
      });
    }

    const emq = tracking?.emqScore ?? null;
    if (emq != null && emq >= 8) {
      checks.push({
        id: 'andromeda_emq',
        pillar: 'signals',
        title: 'Event Match Quality',
        status: 'pass',
        score: 100,
        evidence: `EMQ ${emq.toFixed(1)} ≥ 8`,
      });
    } else if (emq != null) {
      checks.push({
        id: 'andromeda_emq',
        pillar: 'signals',
        title: 'Event Match Quality',
        status: 'warn',
        score: clamp(emq * 10),
        evidence: `EMQ ${emq.toFixed(1)} < 8`,
        recommendation: 'Hash email/phone + send fbp/fbc/external_id on Purchase.',
      });
    } else if (opts.mode === 'account') {
      checks.push({
        id: 'andromeda_emq',
        pillar: 'signals',
        title: 'Event Match Quality',
        status: 'warn',
        score: 50,
        evidence: 'EMQ unknown',
        recommendation: 'Check Events Manager after CAPI is live.',
      });
    }
  } else {
    checks.push({
      id: 'andromeda_capi',
      pillar: 'signals',
      title: 'Conversions API',
      status: 'warn',
      score: 55,
      evidence: 'Not checked at launch — verify CAPI on /optimize',
      recommendation: 'Keep Shopify → Meta CAPI on for purchase learning.',
    });
  }

  if (opts.objective === 'OUTCOME_TRAFFIC') {
    checks.push({
      id: 'andromeda_objective',
      pillar: 'signals',
      title: 'Optimization event',
      status: 'warn',
      score: 35,
      evidence: 'Traffic optimizes for clicks — weak training for purchase retrieval',
      recommendation: 'Prefer Sales + Purchase for store ROAS under Andromeda.',
    });
  } else if (opts.objective === 'OUTCOME_SALES' || !opts.objective) {
    checks.push({
      id: 'andromeda_objective',
      pillar: 'signals',
      title: 'Optimization event',
      status: 'pass',
      score: 100,
      evidence: opts.objective === 'OUTCOME_SALES' ? 'Sales / Purchase' : 'Objective unset (suite default)',
    });
  }

  const score = clamp(
    checks.reduce((s, c) => s + c.score, 0) / Math.max(1, checks.length)
  );
  return { score, checks };
}

function scoreDeliveryPillar(opts: {
  interestCount?: number;
  placements?: AndromedaPlacements | null;
  mode: 'account' | 'launch';
}): { score: number; checks: AndromedaCheck[] } {
  const checks: AndromedaCheck[] = [];
  const interests = opts.interestCount ?? 0;

  if (opts.mode === 'launch') {
    if (interests <= 3) {
      checks.push({
        id: 'andromeda_audience',
        pillar: 'delivery',
        title: 'Audience openness',
        status: 'pass',
        score: 100,
        evidence:
          interests === 0
            ? 'Broad / few interests — Andromeda can search a larger eligible pool'
            : `${interests} interest(s) — room for retrieval to match`,
      });
    } else if (interests <= 8) {
      checks.push({
        id: 'andromeda_audience',
        pillar: 'delivery',
        title: 'Audience openness',
        status: 'warn',
        score: 60,
        evidence: `${interests} interests — creative is targeting; over-stacking shrinks the pool`,
        recommendation: 'Trim to 2–4 strong interests or lean on Advantage+ Audience.',
      });
    } else {
      checks.push({
        id: 'andromeda_audience',
        pillar: 'delivery',
        title: 'Audience openness',
        status: 'warn',
        score: 30,
        evidence: `${interests} interests — narrow cages fight Andromeda retrieval`,
        recommendation: 'Remove weak interests; let creative + Purchase signal find buyers.',
      });
    }

    const p = opts.placements;
    if (p) {
      const on = [p.fb_feed, p.ig_feed, p.stories, p.reels].filter(Boolean).length;
      if (on >= 3) {
        checks.push({
          id: 'andromeda_placements',
          pillar: 'delivery',
          title: 'Placement breadth',
          status: 'pass',
          score: 100,
          evidence: `${on} placements enabled`,
        });
      } else if (on >= 2) {
        checks.push({
          id: 'andromeda_placements',
          pillar: 'delivery',
          title: 'Placement breadth',
          status: 'warn',
          score: 70,
          evidence: `${on} placements — add Stories/Reels when you have 9:16 creative`,
        });
      } else {
        checks.push({
          id: 'andromeda_placements',
          pillar: 'delivery',
          title: 'Placement breadth',
          status: 'warn',
          score: 45,
          evidence: 'Very few placements — Advantage+ placements usually help retrieval',
          recommendation: 'Enable Feed + Stories/Reels with matching creative sizes.',
        });
      }
    } else {
      checks.push({
        id: 'andromeda_placements',
        pillar: 'delivery',
        title: 'Placement breadth',
        status: 'pass',
        score: 85,
        evidence: 'Default / Advantage+ placements assumed',
      });
    }
  } else {
    checks.push({
      id: 'andromeda_audience',
      pillar: 'delivery',
      title: 'Audience openness',
      status: 'pass',
      score: 75,
      evidence: 'Account view — prefer broad delivery once creative diversity + CAPI are strong',
      recommendation: 'Avoid stacking 8+ interests on conversion campaigns.',
    });
    checks.push({
      id: 'andromeda_placements',
      pillar: 'delivery',
      title: 'Placement breadth',
      status: 'pass',
      score: 80,
      evidence: 'Prefer Advantage+ placements with format-matched creatives',
    });
  }

  const score = clamp(
    checks.reduce((s, c) => s + c.score, 0) / Math.max(1, checks.length)
  );
  return { score, checks };
}

function scoreFreshnessPillar(
  diversity: DiversityReport,
  mode: 'account' | 'launch'
): { score: number; checks: AndromedaCheck[] } {
  const checks: AndromedaCheck[] = [];
  const fatigued = diversity.fatigued.length;

  if (mode === 'launch') {
    checks.push({
      id: 'andromeda_fresh',
      pillar: 'freshness',
      title: 'Creative freshness',
      status: 'pass',
      score: 90,
      evidence: 'New launch pack — no frequency history yet',
    });
  } else if (fatigued === 0) {
    checks.push({
      id: 'andromeda_fresh',
      pillar: 'freshness',
      title: 'Creative freshness',
      status: 'pass',
      score: 100,
      evidence: 'No fatigued creatives (freq ≥ 3.5 with soft CTR)',
    });
  } else {
    checks.push({
      id: 'andromeda_fresh',
      pillar: 'freshness',
      title: 'Creative freshness',
      status: 'warn',
      score: clamp(100 - fatigued * 25),
      evidence: `${fatigued} fatigued creative(s)`,
      recommendation: 'Pause fatigued ads and inject new concept angles.',
    });
  }

  const diversityFloor = diversity.diversityScore;
  checks.push({
    id: 'andromeda_diversity_score',
    pillar: 'freshness',
    title: 'Diversity engine',
    status: diversityFloor >= 60 ? 'pass' : diversityFloor >= 40 ? 'warn' : 'fail',
    score: diversityFloor,
    evidence: `Creative diversity score ${diversityFloor}/100`,
    recommendation:
      diversityFloor < 60
        ? 'Consolidate near-dupes and add formats/concepts.'
        : undefined,
  });

  const score = clamp(
    checks.reduce((s, c) => s + c.score, 0) / Math.max(1, checks.length)
  );
  return { score, checks };
}

/**
 * Andromeda readiness: how well creatives + signals + delivery set up Meta's
 * ads retrieval engine to shortlist our ads. Meta runs Andromeda — we score fit.
 */
export function scoreAndromedaReadiness(
  input: AndromedaReadinessInput
): AndromedaReadinessReport {
  const creatives = input.creatives || [];
  const diversity = analyzeCreativeDiversity(creatives);
  const threshold = input.readyThreshold ?? DEFAULT_READY;

  const diversityPillar = scoreDiversityPillar(diversity, creatives, input.mode);
  const signalsPillar = scoreSignalsPillar(input.tracking, {
    hasPixel: input.hasPixel,
    objective: input.objective,
    mode: input.mode,
  });
  const deliveryPillar = scoreDeliveryPillar({
    interestCount: input.interestCount,
    placements: input.placements,
    mode: input.mode,
  });
  const freshnessPillar = scoreFreshnessPillar(diversity, input.mode);

  const pillars: AndromedaReadinessReport['pillars'] = {
    diversity: { score: diversityPillar.score, weight: ANDROMEDA_PILLAR_WEIGHTS.diversity },
    signals: { score: signalsPillar.score, weight: ANDROMEDA_PILLAR_WEIGHTS.signals },
    delivery: { score: deliveryPillar.score, weight: ANDROMEDA_PILLAR_WEIGHTS.delivery },
    freshness: { score: freshnessPillar.score, weight: ANDROMEDA_PILLAR_WEIGHTS.freshness },
  };

  const checks = [
    ...diversityPillar.checks,
    ...signalsPillar.checks,
    ...deliveryPillar.checks,
    ...freshnessPillar.checks,
  ];

  const score = clamp(
    (Object.keys(pillars) as AndromedaPillarId[]).reduce(
      (s, k) => s + pillars[k].score * pillars[k].weight,
      0
    )
  );

  const hardBlockers = checks
    .filter((c) => c.blocksLaunch && c.status === 'fail')
    .map((c) => c.recommendation || c.evidence);
  const softWarnings = checks
    .filter((c) => c.status === 'warn')
    .map((c) => c.recommendation || c.evidence);

  const recommendations = [
    ...new Set(
      checks
        .filter((c) => c.status !== 'pass' && c.recommendation)
        .map((c) => c.recommendation!)
    ),
  ];

  const canLaunch = input.mode === 'account' ? true : hardBlockers.length === 0;
  const ready = score >= threshold && hardBlockers.length === 0;

  const grade = gradeFrom(score);
  const summary = ready
    ? `Andromeda-ready · ${score}/100 (${grade}) — diverse creatives + clean signals help Meta shortlist your ads.`
    : hardBlockers.length
      ? `Blocked for Andromeda fit · ${score}/100 — fix near-dupes / concept variety before Meta create.`
      : `Needs Andromeda prep · ${score}/100 (${grade}) — improve diversity, signals, or audience openness.`;

  return {
    score,
    grade,
    ready,
    canLaunch,
    hardBlockers,
    softWarnings,
    pillars,
    checks,
    recommendations,
    diversity,
    summary,
  };
}
