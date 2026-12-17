import type { GeneratedAd } from '@/types/database';
import {
  type CampaignLaunchInput,
  getObjectiveConfig,
  META_CTA_OPTIONS,
  normalizeWebsiteCta,
  isHttpsWebsiteUrl,
} from '@/lib/meta-campaign';
import { resolvePublicCreativeImageUrl } from '@/lib/meta';
import {
  creativesFromLaunchAds,
  scoreAndromedaReadiness,
  type AndromedaReadinessReport,
} from '@/lib/meta-optimize/andromeda-readiness';

export type ValidationItem = {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  message: string;
};

export type CampaignValidationResult = {
  valid: boolean;
  can_launch: boolean;
  items: ValidationItem[];
  errors: string[];
  warnings: string[];
  andromeda?: AndromedaReadinessReport;
};

const VALID_CTAS = new Set(META_CTA_OPTIONS.map((c) => c.value));

/** True Stories / Reels creatives (9:16) — square Feed images will crop on Reels. */
export function isVerticalNineSixteenCreative(ad: {
  ad_format?: string | null;
  media_payload?: { aspect?: string | null; video_url?: string | null } | null;
}): boolean {
  const format = String(ad.ad_format || '').toLowerCase();
  if (format === 'stories' || format === 'video') return true;
  const aspect = String(ad.media_payload?.aspect || '');
  return aspect === '9:16';
}

export function validateCampaignLaunch(opts: {
  input: Partial<CampaignLaunchInput>;
  ads?: Array<
    Pick<GeneratedAd, 'id' | 'copy_text' | 'headline' | 'image_url' | 'status'> & {
      ad_format?: string | null;
      media_payload?: { aspect?: string | null; video_url?: string | null } | null;
    }
  >;
  meta_connected?: boolean;
  has_pixel?: boolean;
  page_id?: string | null;
}): CampaignValidationResult {
  const items: ValidationItem[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  const input = opts.input;
  const ads = (opts.ads || []).filter((a) => a.status === 'approved');

  // Meta connection
  if (opts.meta_connected) {
    items.push({
      id: 'meta_connected',
      label: 'Meta ad account connected',
      status: 'pass',
      message: 'OAuth token is valid',
    });
  } else {
    items.push({
      id: 'meta_connected',
      label: 'Meta ad account connected',
      status: 'warn',
      message: 'Not connected — campaign will save as local draft only',
    });
    warnings.push('Connect Meta to publish live on Facebook & Instagram');
  }

  // Page ID
  if (opts.page_id && opts.page_id !== 'me') {
    items.push({
      id: 'page_id',
      label: 'Facebook Page linked',
      status: 'pass',
      message: `Page ID: ${opts.page_id}`,
    });
  } else if (opts.meta_connected) {
    items.push({
      id: 'page_id',
      label: 'Facebook Page linked',
      status: 'warn',
      message:
        'No Page on this Meta login yet — reconnect Facebook (we auto-pick your Page) or set META_PAGE_ID',
    });
    warnings.push('Facebook Page ID not linked yet');
  }

  // Campaign name
  if (input.name?.trim()) {
    items.push({
      id: 'name',
      label: 'Campaign name',
      status: input.name.length > 400 ? 'fail' : 'pass',
      message:
        input.name.length > 400
          ? 'Name exceeds 400 characters'
          : `"${input.name.trim().slice(0, 50)}${input.name.length > 50 ? '…' : ''}"`,
    });
    if (input.name.length > 400) errors.push('Campaign name must be ≤ 400 characters');
  } else {
    items.push({
      id: 'name',
      label: 'Campaign name',
      status: 'fail',
      message: 'Required',
    });
    errors.push('Campaign name is required');
  }

  // Objective
  const objConfig = getObjectiveConfig(input.objective || '');
  if (input.objective) {
    items.push({
      id: 'objective',
      label: 'Campaign objective',
      status: 'pass',
      message: objConfig.label,
    });
  } else {
    items.push({
      id: 'objective',
      label: 'Campaign objective',
      status: 'fail',
      message: 'Select an objective',
    });
    errors.push('Objective is required');
  }

  // Pixel required for Sales (ATC → Purchase). Traffic is advanced-only for stores.
  if (input.objective === 'OUTCOME_SALES') {
    if (opts.has_pixel) {
      items.push({
        id: 'pixel',
        label: 'Meta Pixel for Purchase',
        status: 'pass',
        message: 'Pixel linked — Sales will optimize for Purchase',
      });
    } else {
      items.push({
        id: 'pixel',
        label: 'Meta Pixel for Purchase',
        status: 'fail',
        message:
          'Required for Sales — link a website Pixel (Events Manager: PageView, ATC, Purchase) before launch',
      });
      errors.push(
        'Meta Pixel is required for Sales campaigns. Connect Pixel in Campaigns → Meta assets.'
      );
    }
  }

  if (input.objective === 'OUTCOME_TRAFFIC') {
    items.push({
      id: 'traffic_warning',
      label: 'Traffic objective',
      status: 'warn',
      message:
        'Traffic optimizes for clicks, not purchases. Store subscribers should use Sales + Pixel.',
    });
    warnings.push(
      'Traffic will not optimize for AddToCart/Purchase — prefer Sales for store ROAS'
    );
  }

  // Budget
  const budget = Number(input.budget);
  const budgetType = input.budget_type || 'daily';
  if (budget >= 100) {
    items.push({
      id: 'budget',
      label: `${budgetType === 'lifetime' ? 'Lifetime' : 'Daily'} budget`,
      status: 'pass',
      message: `₹${budget.toLocaleString('en-IN')}${budgetType === 'daily' ? '/day' : ' total'}`,
    });
  } else {
    items.push({
      id: 'budget',
      label: 'Budget',
      status: 'fail',
      message: 'Minimum ₹100 required',
    });
    errors.push('Minimum budget is ₹100');
  }

  // Destination URL — website / Shopify only
  const url = input.website_url?.trim() || '';
  if (isHttpsWebsiteUrl(url)) {
    items.push({
      id: 'url',
      label: 'Website destination (Shopify/store)',
      status: 'pass',
      message: url.length > 50 ? `${url.slice(0, 50)}…` : url,
    });
  } else {
    items.push({
      id: 'url',
      label: 'Website destination (Shopify/store)',
      status: 'fail',
      message: 'Must be a valid https:// store URL (not WhatsApp)',
    });
    errors.push('Destination URL must be your https:// website/store link');
  }

  // CTA — website traffic buttons only
  const cta = normalizeWebsiteCta(input.cta || input.audience?.cta || 'SHOP_NOW');
  if (VALID_CTAS.has(cta as (typeof META_CTA_OPTIONS)[number]['value'])) {
    items.push({
      id: 'cta',
      label: 'Call to action',
      status: 'pass',
      message: cta.replace(/_/g, ' '),
    });
  } else {
    items.push({
      id: 'cta',
      label: 'Call to action',
      status: 'fail',
      message: `Invalid CTA: ${cta}`,
    });
    errors.push(`Invalid CTA button: ${cta}`);
  }

  // Audience age
  const ageMin = Number(input.audience?.age_min) || 18;
  const ageMax = Number(input.audience?.age_max) || 65;
  if (ageMin <= ageMax && ageMin >= 13 && ageMax <= 65) {
    items.push({
      id: 'age',
      label: 'Age range',
      status: 'pass',
      message: `${ageMin}–${ageMax}`,
    });
  } else {
    items.push({
      id: 'age',
      label: 'Age range',
      status: 'fail',
      message: 'Age must be 13–65 with min ≤ max',
    });
    errors.push('Invalid age range');
  }

  // Schedule
  if (input.audience?.end_date && input.audience?.start_date) {
    const start = new Date(input.audience.start_date);
    const end = new Date(input.audience.end_date);
    if (end >= start) {
      items.push({
        id: 'schedule',
        label: 'Schedule',
        status: 'pass',
        message: `${input.audience.start_date} → ${input.audience.end_date}`,
      });
    } else {
      items.push({
        id: 'schedule',
        label: 'Schedule',
        status: 'fail',
        message: 'End date must be after start date',
      });
      errors.push('End date must be after start date');
    }
  } else {
    items.push({
      id: 'schedule',
      label: 'Schedule',
      status: 'pass',
      message: 'Runs continuously from launch',
    });
  }

  // Creatives
  const selectedIds = input.ad_ids || [];
  const selectedAds = ads.filter((a) => selectedIds.includes(a.id));

  if (selectedAds.length === 0) {
    items.push({
      id: 'creatives',
      label: 'Approved creatives',
      status: 'fail',
      message: 'Select at least one approved ad',
    });
    errors.push('Select at least one approved creative');
  } else {
    items.push({
      id: 'creatives',
      label: 'Approved creatives',
      status: 'pass',
      message: `${selectedAds.length} ad${selectedAds.length > 1 ? 's' : ''} selected`,
    });

    const placements = input.audience?.placements;
    const wantsReelsOrStories = Boolean(placements?.reels || placements?.stories);
    if (wantsReelsOrStories) {
      const hasVertical = selectedAds.some((ad) => isVerticalNineSixteenCreative(ad));
      if (!hasVertical) {
        items.push({
          id: 'reels_vertical_creative',
          label: 'Reels / Stories creative',
          status: 'warn',
          message:
            'Reels/Stories are on but no 9:16 Stories or Video creative is selected — Feed images will crop the product. Add a Stories/Video creative or turn Reels off.',
        });
        warnings.push(
          'Select a 9:16 Stories or Video creative for Reels, or disable Reels placements'
        );
      } else {
        items.push({
          id: 'reels_vertical_creative',
          label: 'Reels / Stories creative',
          status: 'pass',
          message: 'At least one 9:16 Stories/Video creative selected',
        });
      }
    }

    for (const ad of selectedAds) {
      const headline = (ad.headline || '').trim();
      const copy = (ad.copy_text || '').trim();

      if (!headline) {
        items.push({
          id: `headline_${ad.id}`,
          label: `Headline (variant)`,
          status: 'fail',
          message: 'Required — Meta ads need a headline',
        });
        errors.push('Each creative needs a headline');
      } else if (headline.length > 40) {
        items.push({
          id: `headline_${ad.id}`,
          label: `Headline (variant)`,
          status: 'fail',
          message: `${headline.length}/40 chars — too long`,
        });
        errors.push(`Headline exceeds 40 characters`);
      }
      if (!copy) {
        items.push({
          id: `copy_${ad.id}`,
          label: `Primary text (variant)`,
          status: 'fail',
          message: 'Required — Meta ads need primary text',
        });
        errors.push('Each creative needs primary text (ad copy)');
      } else if (copy.length > 2200) {
        items.push({
          id: `copy_${ad.id}`,
          label: `Primary text (variant)`,
          status: 'fail',
          message: `${copy.length}/2200 chars — too long`,
        });
        errors.push(`Primary text exceeds 2200 characters`);
      }
      if (!ad.image_url) {
        items.push({
          id: `image_${ad.id}`,
          label: `Creative image`,
          status: 'fail',
          message: 'Image URL missing',
        });
        errors.push('Creative image URL is required');
      } else {
        const publicImage = resolvePublicCreativeImageUrl(ad.image_url);
        if (!publicImage || !/^https:\/\//i.test(publicImage)) {
          items.push({
            id: `image_${ad.id}`,
            label: `Creative image`,
            status: 'warn',
            message:
              'Image must resolve to a public HTTPS URL (Shopify/CDN). Re-generate or pick another creative.',
          });
          warnings.push('Ensure creative images are publicly accessible via HTTPS');
        }
      }
    }
  }

  // Meta Andromeda readiness — creative diversity + signal/delivery fit
  const andromeda = scoreAndromedaReadiness({
    mode: 'launch',
    creatives: creativesFromLaunchAds(selectedAds),
    objective: input.objective || null,
    interestCount: Array.isArray(input.audience?.interests)
      ? input.audience!.interests!.filter(Boolean).length
      : 0,
    placements: input.audience?.placements || null,
    hasPixel: Boolean(opts.has_pixel),
  });

  items.push({
    id: 'andromeda_score',
    label: `Andromeda readiness · ${andromeda.score}/100 (${andromeda.grade})`,
    status: andromeda.ready ? 'pass' : andromeda.canLaunch ? 'warn' : 'fail',
    message: andromeda.summary,
  });

  for (const check of andromeda.checks) {
    if (check.status === 'pass') continue;
    items.push({
      id: check.id,
      label: check.title,
      status: check.blocksLaunch && check.status === 'fail' ? 'fail' : check.status,
      message: check.recommendation
        ? `${check.evidence} — ${check.recommendation}`
        : check.evidence,
    });
    if (check.blocksLaunch && check.status === 'fail') {
      errors.push(check.recommendation || check.evidence);
    } else if (check.status === 'warn') {
      warnings.push(check.recommendation || check.evidence);
    }
  }

  const valid = errors.length === 0;
  const can_launch = valid && selectedAds.length > 0 && andromeda.canLaunch;

  return { valid, can_launch, items, errors, warnings, andromeda };
}
