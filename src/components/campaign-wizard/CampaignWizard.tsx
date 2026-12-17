'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Target,
  Users,
  IndianRupee,
  Image as ImageIcon,
  Eye,
  Rocket,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Link2,
  Check,
  AlertCircle,
  Megaphone,
  MapPin,
  Calendar,
  LayoutGrid,
  X,
  Plus,
  Copy,
  Pencil,
} from 'lucide-react';
import type { GeneratedAd, MetaCampaign } from '@/types/database';
import { META_AD_FORMATS } from '@/lib/creatives';
import {
  CAMPAIGN_OBJECTIVES,
  DEFAULT_CAMPAIGN_OBJECTIVE,
  META_CTA_OPTIONS,
  type PlacementToggles,
  type CampaignObjective,
} from '@/lib/meta-campaign';
import { CAMPAIGN_TEMPLATES, getCampaignTemplate, getDefaultSalesTemplate } from '@/lib/campaign-templates';
import {
  loadCampaignPrefill,
  clearCampaignPrefill,
  type CampaignPrefill,
} from '@/lib/campaign-prefill';
import {
  suggestAudience,
  citiesCsvFromTiers,
  CITY_TIER_META,
  DEFAULT_SALES_CITY_TIERS,
  type CityTier,
} from '@/lib/audience-suggest';
import type { CampaignValidationResult } from '@/lib/campaign-validation';
import { formatCurrency } from '@/lib/utils';
import { WizardStepper } from './WizardStepper';
import { ValidationChecklist } from './ValidationChecklist';
import { TrackingReadinessChecklist } from './TrackingReadinessChecklist';
import { FacebookAdPreview, previewFormatFromAdFormat } from '@/components/ad-preview/FacebookAdPreview';
import MetaAssetPicker from '@/components/MetaAssetPicker';
import {
  todayInIndia,
  timezoneWarningMessage,
  isIndiaTimezone,
} from '@/lib/meta-timezone';

const WIZARD_STEPS = [
  { id: 'goal', label: 'Campaign Goal', shortLabel: 'Goal' },
  { id: 'audience', label: 'Audience', shortLabel: 'Audience' },
  { id: 'budget', label: 'Budget & Schedule', shortLabel: 'Budget' },
  { id: 'creatives', label: 'Creatives', shortLabel: 'Ads' },
  { id: 'review', label: 'Review', shortLabel: 'Review' },
  { id: 'launch', label: 'Launch', shortLabel: 'Launch' },
];

const DEFAULT_PLACEMENTS: PlacementToggles = {
  reels: true,
  ig_feed: true,
  fb_feed: true,
  stories: true,
};

/** Weak placeholders that must be replaced by Sales playbook / competitor suggest. */
function isWeakAudience(locations: string, interests: string): boolean {
  const loc = locations.trim().toLowerCase();
  const ints = interests.trim().toLowerCase();
  if (!loc || !ints) return true;
  if (ints === 'online shopping, gifting' || ints === 'online shopping') return true;
  if (loc === 'mumbai, delhi, bengaluru, hyderabad, pune') return true;
  if (ints.split(',').filter(Boolean).length < 3) return true;
  return false;
}

const META_CONNECT_ERRORS: Record<string, string> = {
  meta_demo_blocked: 'Meta connect needs a session. Refresh and try Connect with Facebook again.',
  meta_not_configured:
    'Facebook connect is not enabled on this AdForge install yet. The platform Meta App must be configured on the server (not by each customer).',
  meta_platform_setup:
    'Facebook connect is not enabled on this AdForge install yet. The platform Meta App must be configured on the server (not by each customer).',
  meta_login_required: 'Sign in first, then connect with Facebook.',
  meta_denied: 'Facebook login was cancelled. Click Connect with Facebook to try again.',
  meta_invalid:
    'Meta rejected the login URL. In Meta Developer → your app → App Domains add adforge.arhamtechnology.com, and under Facebook Login → Settings add Valid OAuth Redirect URI: https://adforge.arhamtechnology.com/api/oauth/meta/callback — then try Connect again.',
  meta_failed:
    'Meta connect failed while talking to Facebook. Try Connect with Facebook again.',
};

function diwaliSquareCarouselId(ads: GeneratedAd[]): string | null {
  for (let i = ads.length - 1; i >= 0; i -= 1) {
    const ad = ads[i];
    const cards = ad.media_payload?.cards || [];
    if (
      ad.ad_format === 'carousel' &&
      ad.angle === 'diwali-1x1' &&
      ad.media_payload?.aspect === '1:1' &&
      cards.length >= 2
    ) {
      return ad.id;
    }
  }
  return null;
}

function squarePackIds(ads: GeneratedAd[]): string[] {
  return ads
    .filter((ad) => ad.ad_format === 'single_image' && ad.angle === 'diwali-1x1')
    .map((ad) => ad.id);
}

function newestCarouselId(ads: GeneratedAd[]): string | null {
  for (let i = ads.length - 1; i >= 0; i -= 1) {
    const ad = ads[i];
    if (ad.ad_format === 'carousel' && (ad.media_payload?.cards?.length || 0) >= 2) {
      return ad.id;
    }
  }
  return null;
}

export function CampaignWizard({
  campaigns: initialCampaigns,
  approvedAds: initialAds,
  metaConnected,
  websiteUrl: initialWebsiteUrl,
  initialTemplateId,
  fromAds,
  pageId: initialPageId,
  pageName: initialPageName,
  pixelId: initialPixelId,
  pixelName: initialPixelName,
  timezoneName: initialTimezoneName,
  timezoneId: initialTimezoneId,
  userId: subscriberUserId,
}: {
  campaigns: MetaCampaign[];
  approvedAds: GeneratedAd[];
  metaConnected: boolean;
  websiteUrl: string;
  initialTemplateId?: string;
  fromAds?: boolean;
  pageId?: string | null;
  pageName?: string | null;
  pixelId?: string | null;
  pixelName?: string | null;
  timezoneName?: string | null;
  timezoneId?: number | null;
  userId?: string | null;
}) {
  const searchParams = useSearchParams();
  const [step, setStep] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [metaPageId, setMetaPageId] = useState(initialPageId || null);
  const [metaPageName, setMetaPageName] = useState(initialPageName || null);
  const [metaPixelName, setMetaPixelName] = useState(initialPixelName || null);
  const [metaPixelId, setMetaPixelId] = useState(initialPixelId || null);
  const [timezoneName, setTimezoneName] = useState(initialTimezoneName || null);
  const [timezoneId, setTimezoneId] = useState<number | null>(
    initialTimezoneId ?? null
  );

  // Form state — bootstrap Sales cities/interests immediately (never leave weak defaults)
  const audienceBootstrap = suggestAudience({
    websiteUrl: initialWebsiteUrl,
    brandName: null,
    category: null,
  });
  const [name, setName] = useState('');
  const [objective, setObjective] = useState(DEFAULT_CAMPAIGN_OBJECTIVE);
  const [budgetType, setBudgetType] = useState<'daily' | 'lifetime'>('daily');
  const [budget, setBudget] = useState('500');
  const [startDate, setStartDate] = useState(todayInIndia());
  const [endDate, setEndDate] = useState('');
  const [ageMin, setAgeMin] = useState('18');
  const [ageMax, setAgeMax] = useState('65');
  const [gender, setGender] = useState<'ALL' | 'MEN' | 'WOMEN'>('ALL');
  const [locations, setLocations] = useState(audienceBootstrap.citiesCsv);
  const [interests, setInterests] = useState(audienceBootstrap.interestsCsv);
  const [placements, setPlacements] = useState<PlacementToggles>(DEFAULT_PLACEMENTS);
  const [websiteUrl, setWebsiteUrl] = useState(initialWebsiteUrl);
  const [cta, setCta] = useState('SHOP_NOW');
  const [linkDescription, setLinkDescription] = useState('');
  const diwaliCarouselId = diwaliSquareCarouselId(initialAds);
  const squareIds = squarePackIds(initialAds);
  const carouselFirstId = newestCarouselId(initialAds);
  const [selectedAds, setSelectedAds] = useState<string[]>(
    diwaliCarouselId
      ? [diwaliCarouselId]
      : squareIds.length
        ? squareIds
        : carouselFirstId
          ? [carouselFirstId]
          : initialAds.map((a) => a.id)
  );
  const [previewAdId, setPreviewAdId] = useState<string | null>(
    diwaliCarouselId || squareIds[0] || carouselFirstId || initialAds[0]?.id || null
  );

  const [validation, setValidation] = useState<CampaignValidationResult | null>(null);
  const [validating, setValidating] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    initialTemplateId || null
  );
  const [lastLaunchedId, setLastLaunchedId] = useState<string | null>(null);
  const [lastLaunchMetaSynced, setLastLaunchMetaSynced] = useState(false);
  const [lastLaunchMetaError, setLastLaunchMetaError] = useState<string | null>(null);
  const [prefillBanner, setPrefillBanner] = useState<string | null>(
    fromAds ? 'Strategy imported from competitor ads — review and launch' : null
  );
  const [audienceHint, setAudienceHint] = useState<string | null>(null);
  const [audienceLoading, setAudienceLoading] = useState(false);
  /** India city tiers pushed to Meta geo (resolved via Targeting Search at launch). */
  const [cityTiers, setCityTiers] = useState<CityTier[]>([...DEFAULT_SALES_CITY_TIERS]);
  /** Meta-style browse suggestions (click to add). */
  const [interestSuggestions, setInterestSuggestions] = useState<string[]>(
    audienceBootstrap.suggestedInterests || []
  );
  const [interestDraft, setInterestDraft] = useState('');

  const approvedAds = initialAds;
  const tzInfo = { timezone_id: timezoneId, timezone_name: timezoneName };
  const tzWarning = metaConnected ? timezoneWarningMessage(tzInfo) : null;
  const tzIsIndia = isIndiaTimezone(tzInfo);

  useEffect(() => {
    setTimezoneName(initialTimezoneName || null);
    setTimezoneId(initialTimezoneId ?? null);
  }, [initialTimezoneName, initialTimezoneId]);

  useEffect(() => {
    if (initialWebsiteUrl) setWebsiteUrl(initialWebsiteUrl);
  }, [initialWebsiteUrl]);

  useEffect(() => {
    const code = searchParams.get('error');
    if (code && META_CONNECT_ERRORS[code]) {
      setError(META_CONNECT_ERRORS[code]);
    }
    if (searchParams.get('connected') === 'true') {
      const tzNote = timezoneName ? ` · Timezone: ${timezoneName}` : '';
      setToast(
        metaPixelId
          ? `Meta connected — Page${metaPageName ? ` (${metaPageName})` : ''} + Pixel linked${tzNote}.`
          : `Meta connected — Page linked${tzNote}. Pixel not found on this ad account yet (create a Pixel in Events Manager, then Reconnect).`
      );
    }
  }, [searchParams, metaPixelId, metaPageName, timezoneName]);

  function applyTemplate(templateId: string) {
    const t = getCampaignTemplate(templateId);
    if (!t) return;
    setSelectedTemplateId(templateId);
    setName(`${t.name_prefix} · ${new Date().toLocaleDateString('en-IN')}`);
    setObjective(t.objective as CampaignObjective);
    setBudget(String(t.budget));
    setBudgetType(t.budget_type);
    setCta(t.cta);
    setAgeMin(String(t.age_min));
    setAgeMax(String(t.age_max));
    setGender(t.gender);
    // Never let templates wipe in weak Online shopping-only audience
    const playbook = suggestAudience({
      websiteUrl: websiteUrl || initialWebsiteUrl,
      category: null,
    });
    const nextLoc = isWeakAudience(t.locations, t.interests) ? playbook.citiesCsv : t.locations;
    const nextInt = isWeakAudience(t.locations, t.interests) ? playbook.interestsCsv : t.interests;
    setLocations(nextLoc);
    setInterests(nextInt);
    setPlacements({ ...t.placements });
    if (t.link_description) setLinkDescription(t.link_description);
  }

  function applyPrefill(prefill: CampaignPrefill) {
    if (prefill.name) setName(prefill.name);
    if (prefill.objective) setObjective(prefill.objective as CampaignObjective);
    if (prefill.budget) setBudget(String(prefill.budget));
    if (prefill.budget_type) setBudgetType(prefill.budget_type);
    if (prefill.cta) setCta(prefill.cta);
    if (prefill.link_description) setLinkDescription(prefill.link_description);
    if (prefill.age_min) setAgeMin(String(prefill.age_min));
    if (prefill.age_max) setAgeMax(String(prefill.age_max));
    if (prefill.gender) setGender(prefill.gender);
    if (prefill.locations) setLocations(prefill.locations);
    if (prefill.interests) setInterests(prefill.interests);
    if (prefill.placements) setPlacements(prefill.placements);
    if (prefill.templateId) setSelectedTemplateId(prefill.templateId);
  }

  function parseInterestList(csv: string): string[] {
    return csv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function interestListToCsv(list: string[]): string {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of list) {
      const v = raw.trim();
      if (!v) continue;
      const key = v.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(v);
    }
    return out.join(', ');
  }

  function removeInterest(name: string) {
    const next = parseInterestList(interests).filter(
      (i) => i.toLowerCase() !== name.toLowerCase()
    );
    setInterests(interestListToCsv(next));
    setInterestSuggestions((prev) =>
      prev.some((p) => p.toLowerCase() === name.toLowerCase())
        ? prev
        : [...prev, name]
    );
  }

  function addInterest(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const current = parseInterestList(interests);
    if (current.some((i) => i.toLowerCase() === trimmed.toLowerCase())) return;
    setInterests(interestListToCsv([...current, trimmed]));
    setInterestSuggestions((prev) =>
      prev.filter((p) => p.toLowerCase() !== trimmed.toLowerCase())
    );
    setInterestDraft('');
  }

  function applyCityTiers(next: CityTier[]) {
    const tiers = next.length ? next : (['tier1'] as CityTier[]);
    setCityTiers(tiers);
    setLocations(citiesCsvFromTiers(tiers));
    const labels = tiers.map((t) => CITY_TIER_META[t].label).join(' + ');
    const count = citiesCsvFromTiers(tiers).split(',').filter(Boolean).length;
    setAudienceHint(
      `${labels} selected (${count} Meta city names). Geo IDs resolve via Meta Targeting Search at launch — unmatched names are skipped.`
    );
  }

  function toggleCityTier(tier: CityTier) {
    const on = cityTiers.includes(tier);
    if (on && cityTiers.length === 1) return; // keep at least one tier
    const next = on ? cityTiers.filter((t) => t !== tier) : [...cityTiers, tier];
    // Keep stable order: tier1 → tier2 → tier3
    const order: CityTier[] = ['tier1', 'tier2', 'tier3'];
    applyCityTiers(order.filter((t) => next.includes(t)));
  }

  async function autoFillAudience(opts?: { force?: boolean }) {
    setAudienceLoading(true);
    // Instant local playbook so UI never stays on weak defaults while API loads
    const storeUrl = websiteUrl || initialWebsiteUrl || '';
    const local = suggestAudience({
      websiteUrl: storeUrl || null,
      brandName: null,
      // Food D2C default when store URL not loaded yet — never leave Online shopping only
      category: storeUrl ? null : 'pickles',
      cityTiers,
    });
    const replace =
      !!opts?.force || isWeakAudience(locations, interests) || !locations.trim() || !interests.trim();
    if (replace) {
      setLocations(local.citiesCsv);
      setInterests(local.interestsCsv);
      setInterestSuggestions(local.suggestedInterests || []);
      setAudienceHint(
        'Sales playbook from your store category applied. Studying website + Meta suggestions…'
      );
    }
    try {
      const qs = new URLSearchParams({
        tiers: cityTiers.join(','),
        resolve: '1',
      });
      const res = await fetch(`/api/campaigns/audience-suggest?${qs}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Audience suggest failed');
      const nextCities = data.citiesCsv || data.cities?.join(', ');
      const nextInterestsRaw = data.interestsCsv || data.interests?.join(', ');
      const nextInterests = nextInterestsRaw
        ? interestListToCsv(
            parseInterestList(String(nextInterestsRaw)).filter(
              (n) => !/pickleball|tops supermarket/i.test(n)
            )
          )
        : '';
      // Always apply API result when forced/replacing — do not re-read stale React state
      if (nextCities && replace) setLocations(nextCities);
      if (nextInterests && replace) setInterests(nextInterests);
      if (Array.isArray(data.suggestedInterests)) {
        setInterestSuggestions(data.suggestedInterests);
      }
      if (Array.isArray(data.cityTiers) && data.cityTiers.length) {
        setCityTiers(data.cityTiers as CityTier[]);
      }
      const why = Array.isArray(data.rationale) ? data.rationale.slice(0, 2).join(' · ') : '';
      const dropped = Array.isArray(data.droppedCities) ? data.droppedCities.length : 0;
      const brand = data.brandName ? ` for ${data.brandName}` : '';
      const src = data.metaResolved
        ? 'Meta Targeting Search (Ads-safe)'
        : data.source === 'subscriber_website'
          ? 'your store website'
          : data.source === 'competitor_library' || data.source === 'competitor_intel'
            ? 'competitor Library / intel'
            : 'India D2C Sales playbook';
      setAudienceHint(
        `Interests auto-filled from ${src}${brand}${why ? ` — ${why}` : ''}.${
          dropped ? ` ${dropped} geo names Meta could not match were skipped.` : ''
        } Click suggestions below to add more.`
      );
    } catch {
      setAudienceHint(
        'Using Sales playbook cities/interests (Meta resolve unavailable). Click suggestion chips to refine.'
      );
    } finally {
      setAudienceLoading(false);
    }
  }

  useEffect(() => {
    const prefill = loadCampaignPrefill();
    if (prefill) {
      applyPrefill(prefill);
      if (prefill.fromAds) {
        const brand = prefill.competitorBrand ? ` (${prefill.competitorBrand})` : '';
        setPrefillBanner(
          `Sales playbook imported from competitor ads${brand} — Pixel + Purchase required. Review and launch.`
        );
      }
      clearCampaignPrefill();
      const weak = isWeakAudience(prefill.locations || '', prefill.interests || '');
      // Always refresh when weak OR missing — from=ads with empty sessionStorage was the live bug
      void autoFillAudience({ force: weak || !prefill.locations || !prefill.interests });
    } else {
      if (initialTemplateId) applyTemplate(initialTemplateId);
      else applyTemplate(getDefaultSalesTemplate().id);
      void autoFillAudience({ force: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When user opens Audience step, refresh if still weak (covers ?from=ads without prefill)
  useEffect(() => {
    if (step !== 1) return;
    if (isWeakAudience(locations, interests)) {
      void autoFillAudience({ force: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // When store URL loads after mount, upgrade category-specific cities/interests
  useEffect(() => {
    if (!websiteUrl || !/^https?:\/\//i.test(websiteUrl)) return;
    if (!isWeakAudience(locations, interests)) {
      // Still enrich food brands that landed on default shopping-only pack
      const ints = interests.toLowerCase();
      if (!/cuisine|cooking|homemade|organic|pickle|foodie/.test(ints)) {
        void autoFillAudience({ force: true });
      }
      return;
    }
    void autoFillAudience({ force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [websiteUrl]);
  const previewAd =
    approvedAds.find((a) => a.id === previewAdId && selectedAds.includes(a.id)) ||
    approvedAds.find((a) => selectedAds.includes(a.id)) ||
    approvedAds[0];
  const previewFormat = previewFormatFromAdFormat(previewAd?.ad_format);
  const previewFormatMeta =
    META_AD_FORMATS[previewAd?.ad_format as keyof typeof META_AD_FORMATS];

  function previewImageUrl(ad: typeof previewAd): string | undefined {
    if (!ad) return undefined;
    const raw =
      ad.media_payload?.poster_url ||
      ad.media_payload?.cards?.[0]?.image_url ||
      ad.media_payload?.frames?.[0]?.image_url ||
      ad.media_payload?.primary_packshot ||
      ad.image_url ||
      '';
    if (!raw) return undefined;
    if (/^https?:\/\//i.test(raw)) {
      return `/api/ads/product-image?src=${encodeURIComponent(raw)}`;
    }
    if (raw.startsWith('/uploads/') && typeof window !== 'undefined') {
      return `/api/ads/product-image?src=${encodeURIComponent(
        `${window.location.origin}${raw}`
      )}`;
    }
    return raw;
  }

  const buildPayload = useCallback(
    () => ({
      name: name || `Campaign · ${new Date().toLocaleDateString('en-IN')}`,
      objective,
      budget: Number(budget),
      budget_type: budgetType,
      website_url: websiteUrl,
      ad_ids: selectedAds,
      cta,
      audience: {
        countries: ['IN'],
        age_min: Number(ageMin),
        age_max: Number(ageMax),
        gender,
        locations: locations.split(',').map((s) => s.trim()).filter(Boolean),
        interests: interests.split(',').map((s) => s.trim()).filter(Boolean),
        placements,
        start_date: startDate,
        end_date: endDate || null,
        cta,
        link_description: linkDescription || null,
      },
    }),
    [
      name,
      objective,
      budget,
      budgetType,
      websiteUrl,
      selectedAds,
      cta,
      ageMin,
      ageMax,
      gender,
      locations,
      interests,
      placements,
      startDate,
      endDate,
      linkDescription,
    ]
  );

  const runValidation = useCallback(async () => {
    setValidating(true);
    try {
      const res = await fetch('/api/campaigns/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json();
      setValidation(data);
      return data as CampaignValidationResult;
    } finally {
      setValidating(false);
    }
  }, [buildPayload]);

  useEffect(() => {
    if (step >= 4) runValidation();
  }, [step, runValidation]);

  function markStepDone(s: number) {
    setCompletedSteps((prev) => new Set([...prev, s]));
  }

  function nextStep() {
    markStepDone(step);
    setStep((s) => Math.min(s + 1, WIZARD_STEPS.length - 1));
  }

  function prevStep() {
    setStep((s) => Math.max(s - 1, 0));
  }

  function toggleAd(id: string) {
    setSelectedAds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      return [...prev, id];
    });
    setPreviewAdId(id);
  }

  function togglePlacement(key: keyof PlacementToggles) {
    setPlacements((p) => ({ ...p, [key]: !p[key] }));
  }

  async function handleLaunch(isDraft: boolean) {
    setError(null);
    const v = await runValidation();
    if (!isDraft && v && !v.can_launch) {
      setError(v.errors[0] || 'Fix validation errors before launching');
      return;
    }

    setLaunching(true);
    try {
      const res = await fetch('/api/campaigns/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...buildPayload(), is_draft: isDraft }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Launch failed');
        return;
      }
      if (data.campaign) {
        setCampaigns((prev) => [data.campaign, ...prev]);
        setLastLaunchedId(data.campaign.id);
        setLastLaunchMetaSynced(Boolean(data.meta_synced));
        setLastLaunchMetaError(
          typeof data.meta_sync_error === 'string' ? data.meta_sync_error : null
        );
        setToast(data.message || 'Campaign created');
        markStepDone(5);
        setStep(5);
      }
    } finally {
      setLaunching(false);
    }
  }

  async function handleConfirm(campaignId: string) {
    setConfirming(campaignId);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/confirm`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Activation failed');
        return;
      }
      if (data.campaign) {
        setCampaigns((prev) =>
          prev.map((c) => (c.id === campaignId ? data.campaign : c))
        );
        setToast(data.message || 'Campaign is live!');
      }
    } finally {
      setConfirming(null);
    }
  }

  async function handleDuplicate(campaignId: string) {
    setDuplicating(campaignId);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/duplicate`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not duplicate campaign');
        return;
      }
      if (data.campaign) {
        setCampaigns((prev) => [data.campaign, ...prev]);
        setToast(data.message || 'Campaign duplicated as a draft');
      }
    } finally {
      setDuplicating(null);
    }
  }

  function audienceFieldToCsv(value: unknown): string | null {
    if (Array.isArray(value)) {
      const parts = value.map((v) => String(v || '').trim()).filter(Boolean);
      return parts.length ? parts.join(', ') : null;
    }
    if (typeof value === 'string' && value.trim()) return value.trim();
    return null;
  }

  function startEdit(campaign: MetaCampaign) {
    if (campaign.status !== 'draft') return;
    const config = (campaign.launch_config || {}) as Record<string, unknown>;
    const audience = (config.audience || {}) as Record<string, unknown>;
    setEditingId(campaign.id);
    setName(campaign.name || '');
    setObjective((campaign.objective as CampaignObjective) || DEFAULT_CAMPAIGN_OBJECTIVE);
    setBudget(String(campaign.budget || 500));
    setBudgetType(config.budget_type === 'lifetime' ? 'lifetime' : 'daily');
    if (campaign.website_url) setWebsiteUrl(campaign.website_url);
    setCta(String(config.cta || audience.cta || 'SHOP_NOW'));
    setAgeMin(String(audience.age_min ?? 18));
    setAgeMax(String(audience.age_max ?? 65));
    const nextGender = String(audience.gender || 'ALL');
    setGender(nextGender === 'MEN' || nextGender === 'WOMEN' ? nextGender : 'ALL');
    // Interests/locations may be CSV strings (seed scripts) or string[]
    const locCsv = audienceFieldToCsv(audience.locations);
    const intCsv = audienceFieldToCsv(audience.interests);
    if (locCsv) setLocations(locCsv);
    if (intCsv) {
      setInterests(
        interestListToCsv(
          parseInterestList(intCsv).filter((n) => !/pickleball|tops supermarket/i.test(n))
        )
      );
    }
    const placementSrc =
      (audience.placements && typeof audience.placements === 'object'
        ? audience.placements
        : config.placements && typeof config.placements === 'object'
          ? config.placements
          : null) as PlacementToggles | null;
    if (placementSrc) {
      setPlacements({ ...DEFAULT_PLACEMENTS, ...placementSrc });
    }
    if (typeof audience.start_date === 'string' && audience.start_date) {
      setStartDate(audience.start_date);
    }
    setEndDate(typeof audience.end_date === 'string' ? audience.end_date : '');
    setLinkDescription(
      typeof audience.link_description === 'string' ? audience.link_description : ''
    );
    const ids = (campaign.ad_ids || []).filter((id) => approvedAds.some((ad) => ad.id === id));
    if (ids.length) {
      setSelectedAds(ids);
      setPreviewAdId(ids[0]);
    }
    setStep(0);
    setError(null);
    setToast(`Editing draft “${campaign.name || 'campaign'}”`);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSaveEdit() {
    if (!editingId) return;
    setSavingEdit(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${editingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save campaign');
        return;
      }
      if (data.campaign) {
        setCampaigns((prev) => prev.map((c) => (c.id === editingId ? data.campaign : c)));
        setEditingId(null);
        setToast(data.message || 'Draft updated');
      }
    } finally {
      setSavingEdit(false);
    }
  }

  const sortedCampaigns = [...campaigns].sort((a, b) => {
    // Drafts first, then newest
    if (a.status === 'draft' && b.status !== 'draft') return -1;
    if (b.status === 'draft' && a.status !== 'draft') return 1;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  const campaignList =
    sortedCampaigns.length > 0 ? (
      <div className="mb-8">
        <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
          <Megaphone className="w-5 h-5" /> Your campaigns
        </h2>
        <p className="text-xs text-[var(--muted)] mb-3">
          Drafts first — including Sales · Dec Sale · City Map. Use Edit or Confirm &amp; Launch.
        </p>
        <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
          {sortedCampaigns.map((c) => (
            <div
              key={c.id}
              className={`meta-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                c.status === 'draft' && /city map/i.test(c.name || '')
                  ? 'border-indigo-300 bg-indigo-50/40'
                  : ''
              }`}
            >
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-semibold">{c.name || c.objective}</p>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full ${
                      c.status === 'active'
                        ? 'bg-green-100 text-green-700'
                        : 'bg-yellow-100 text-yellow-700'
                    }`}
                  >
                    {c.status}
                  </span>
                </div>
                <p className="text-sm text-[var(--muted)] mt-0.5">
                  {formatCurrency(c.budget || 0)}/day ·{' '}
                  {new Date(c.created_at).toLocaleDateString('en-IN')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {c.status === 'draft' && (
                  <button
                    type="button"
                    className="btn-secondary text-sm flex items-center gap-2"
                    onClick={() => startEdit(c)}
                  >
                    <Pencil className="w-4 h-4" />
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary text-sm flex items-center gap-2"
                  onClick={() => handleDuplicate(c.id)}
                  disabled={duplicating === c.id}
                >
                  {duplicating === c.id ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  Duplicate
                </button>
                {c.status === 'draft' && (
                  <button
                    type="button"
                    className="btn-primary text-sm flex items-center gap-2"
                    onClick={() => handleConfirm(c.id)}
                    disabled={confirming === c.id}
                  >
                    {confirming === c.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Rocket className="w-4 h-4" />
                    )}
                    Confirm &amp; Launch
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    ) : null;

  if (approvedAds.length === 0) {
    return (
      <div>
        <div className="meta-card text-center py-16 px-6">
          <ImageIcon className="w-12 h-12 text-[var(--muted)] mx-auto mb-4" />
          <h2 className="text-xl font-bold mb-2">No approved creatives yet</h2>
          <p className="text-[var(--muted)] text-sm mb-6 max-w-md mx-auto">
            Clone competitor ads and approve creatives in Ad Generation, then return here to launch.
          </p>
          <Link href="/ads" className="btn-primary inline-flex items-center gap-2">
            Go to Ad Generation →
          </Link>
        </div>
        {campaignList}
      </div>
    );
  }

  return (
    <div>
      {editingId && (
        <div className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-indigo-950">
            Editing this <strong>draft</strong>. Live campaigns stay as they are — duplicate those if you need a copy.
          </p>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => setEditingId(null)}
          >
            Cancel edit
          </button>
        </div>
      )}

      <div className="mb-4">
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Launch Campaign</h1>
        <p className="text-[var(--muted)] mt-1 text-sm">
          Simple Meta campaign setup — all fields map directly to Facebook Ads Manager
        </p>
      </div>

      {/* Meta status bar */}
      <div
        className={`meta-card p-4 mb-2 flex flex-col sm:flex-row sm:items-center gap-3 ${
          metaConnected ? 'border-green-200 bg-green-50/50' : 'border-amber-200 bg-amber-50/50'
        }`}
      >
        {metaConnected ? (
          <Check className="w-5 h-5 text-[var(--meta-green)] shrink-0" />
        ) : (
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
        )}
        <p className="text-sm flex-1">
          {metaConnected ? (
            <>
              Meta connected — campaigns sync as PAUSED until you confirm launch.
              {metaPageName ? (
                <span className="block text-xs text-[var(--muted)] mt-1">
                  Page: {metaPageName}
                  {metaPixelId
                    ? ` · Pixel: ${metaPixelName || metaPixelId}`
                    : ' · Pixel: not linked yet — create in Meta Events Manager, then Reconnect'}
                  {timezoneName
                    ? ` · Timezone: ${timezoneName}${tzIsIndia ? ' (IST ✓)' : ''}`
                    : ''}
                </span>
              ) : (
                <span className="block text-xs text-[var(--muted)] mt-1">
                  Reconnect anytime to refresh Page + Pixel
                  {timezoneName ? ` · Timezone: ${timezoneName}` : ''}.
                </span>
              )}
            </>
          ) : (
            'Meta not connected — you can save drafts locally. Connect with Facebook to publish live (we pull your ad account automatically).'
          )}
        </p>
        <a
          href="/api/oauth/meta/connect"
          className={`${metaConnected ? 'btn-secondary' : 'btn-primary'} text-sm inline-flex items-center gap-2 shrink-0`}
        >
          <Link2 className="w-4 h-4" />
          {metaConnected ? 'Reconnect Facebook' : 'Connect with Facebook'}
        </a>
      </div>

      {tzWarning && (
        <div className="mb-4 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 text-sm px-4 py-3">
          <strong className="font-semibold">Wrong ad account timezone.</strong> {tzWarning}
        </div>
      )}
      {metaConnected && (
        <MetaAssetPicker
          enabled
          onSaved={(sel) => {
            setMetaPageId(sel.page_id);
            setMetaPageName(sel.page_name);
            setMetaPixelId(sel.pixel_id);
            setMetaPixelName(sel.pixel_name);
            setToast(
              sel.pixel_id
                ? `Saved: Page ${sel.page_name || ''} · Pixel ${sel.pixel_name || sel.pixel_id}`
                : `Saved: Page ${sel.page_name || ''} (no pixel yet)`
            );
          }}
        />
      )}

      <div className="mb-4">
        <TrackingReadinessChecklist
          metaConnected={metaConnected}
          pageId={metaPageId}
          pageName={metaPageName}
          pixelId={metaPixelId}
          pixelName={metaPixelName}
          websiteUrl={websiteUrl}
          userId={subscriberUserId}
          objective={objective}
        />
      </div>

      {campaignList}

      {toast && (
        <div className="mb-4 rounded-lg bg-green-50 border border-green-200 text-green-800 text-sm px-4 py-3">
          {toast}
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3">
          {error}
        </div>
      )}
      {prefillBanner && (
        <div className="mb-4 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-sm px-4 py-3">
          {prefillBanner}
        </div>
      )}

      <WizardStepper steps={WIZARD_STEPS} currentStep={step} completedSteps={completedSteps} />

      <div className="grid lg:grid-cols-5 gap-6">
        {/* Main form */}
        <div className="lg:col-span-3 space-y-4">
          {/* Step 0: Goal */}
          {step === 0 && (
            <div className="meta-card p-6 space-y-5">
              <div className="flex items-center gap-2 mb-1">
                <Target className="w-5 h-5 text-[var(--meta-blue)]" />
                <h2 className="font-semibold text-lg">What&apos;s your campaign goal?</h2>
              </div>
              <div>
                <label className="label">Quick start template</label>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {CAMPAIGN_TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => applyTemplate(t.id)}
                      className={`text-left p-3 rounded-xl border-2 transition-all ${
                        selectedTemplateId === t.id
                          ? 'border-[var(--meta-blue)] bg-blue-50'
                          : 'border-[var(--border)] hover:border-blue-200'
                      }`}
                    >
                      <span className="text-lg">{t.emoji}</span>
                      <p className="font-semibold text-sm mt-1">
                        {t.name}
                        {t.advanced ? (
                          <span className="ml-1 text-[9px] uppercase tracking-wide text-amber-700">
                            advanced
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[10px] text-[var(--muted)] mt-0.5 line-clamp-2">{t.description}</p>
                    </button>
                  ))}
                </div>
              </div>
              {objective === 'OUTCOME_TRAFFIC' && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-sm px-3 py-2">
                  Traffic optimizes for clicks only. For store ATC → Purchase results, use{' '}
                  <strong>Sales</strong> with a linked Pixel.
                </div>
              )}
              <div>
                <label className="label">Campaign name</label>
                <input
                  className="input"
                  placeholder="e.g. Festive Sale · Traffic"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {CAMPAIGN_OBJECTIVES.map((obj) => (
                  <button
                    key={obj.value}
                    type="button"
                    onClick={() => setObjective(obj.value)}
                    className={`text-left p-4 rounded-xl border-2 transition-all ${
                      objective === obj.value
                        ? 'border-[var(--meta-blue)] bg-blue-50'
                        : 'border-[var(--border)] hover:border-blue-200'
                    }`}
                  >
                    <p className="font-semibold text-sm">{obj.label}</p>
                    <p className="text-xs text-[var(--muted)] mt-1">{obj.description}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Step 1: Audience */}
          {step === 1 && (
            <div className="meta-card p-6 space-y-5">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[var(--meta-blue)]" />
                <h2 className="font-semibold text-lg">Who should see your ads?</h2>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">Age min</label>
                  <input type="number" className="input" min={13} max={65} value={ageMin} onChange={(e) => setAgeMin(e.target.value)} />
                </div>
                <div>
                  <label className="label">Age max</label>
                  <input type="number" className="input" min={13} max={65} value={ageMax} onChange={(e) => setAgeMax(e.target.value)} />
                </div>
              </div>
              <div>
                <label className="label">Gender</label>
                <div className="flex gap-2">
                  {(['ALL', 'MEN', 'WOMEN'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGender(g)}
                      className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${
                        gender === g
                          ? 'border-[var(--meta-blue)] bg-blue-50 text-[var(--meta-blue)]'
                          : 'border-[var(--border)]'
                      }`}
                    >
                      {g === 'ALL' ? 'All' : g === 'MEN' ? 'Men' : 'Women'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="label flex items-center gap-1.5 mb-0">
                    <MapPin className="w-3.5 h-3.5" /> Cities (Meta geo)
                  </label>
                  <button
                    type="button"
                    className="text-xs font-semibold text-[var(--meta-blue)] hover:underline disabled:opacity-50"
                    disabled={audienceLoading}
                    onClick={() => void autoFillAudience({ force: true })}
                  >
                    {audienceLoading ? 'Filling…' : 'Auto-fill Cities & Interests'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2 mb-2">
                  {(['tier1', 'tier2', 'tier3'] as CityTier[]).map((tier) => {
                    const meta = CITY_TIER_META[tier];
                    const on = cityTiers.includes(tier);
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => toggleCityTier(tier)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          on
                            ? 'border-[var(--meta-blue)] bg-blue-50 text-[var(--meta-blue)]'
                            : 'border-[var(--border)] text-[var(--muted)]'
                        }`}
                        title={meta.description}
                      >
                        {meta.label} · {meta.cities.length}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  className="input min-h-[72px] text-sm"
                  value={locations}
                  onChange={(e) => setLocations(e.target.value)}
                  placeholder="Mumbai, Delhi, Bengaluru, Hyderabad, Chennai, Kolkata, Pune, Ahmedabad"
                />
                <p className="text-xs text-[var(--muted)] mt-1">
                  Tier 1 = 8 metros · Tier 2 ≈ 97 cities · Tier 3 = more. Only names Meta
                  Targeting Search can resolve are sent to Ads at launch.
                </p>
              </div>
              <div>
                <label className="label">Interests</label>
                <div className="flex flex-wrap gap-1.5 mb-2 min-h-[32px]">
                  {parseInterestList(interests).map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => removeInterest(name)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border border-[var(--meta-blue)] bg-blue-50 text-[var(--meta-blue)]"
                      title="Remove interest"
                    >
                      {name}
                      <X className="w-3 h-3 opacity-70" />
                    </button>
                  ))}
                  {!parseInterestList(interests).length && (
                    <span className="text-xs text-[var(--muted)]">No interests selected yet</span>
                  )}
                </div>
                <div className="flex gap-2 mb-2">
                  <input
                    className="input flex-1"
                    value={interestDraft}
                    onChange={(e) => setInterestDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addInterest(interestDraft);
                      }
                    }}
                    placeholder="Type an interest and press Enter"
                  />
                  <button
                    type="button"
                    className="btn-secondary text-xs inline-flex items-center gap-1 shrink-0"
                    onClick={() => addInterest(interestDraft)}
                    disabled={!interestDraft.trim()}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
                {interestSuggestions.length > 0 && (
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wide">
                      Suggestions ({interestSuggestions.length}) — click to add
                    </p>
                    <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto pr-1">
                      {interestSuggestions.map((name) => (
                        <button
                          key={name}
                          type="button"
                          onClick={() => addInterest(name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border border-dashed border-[var(--border)] hover:border-[var(--meta-blue)] hover:text-[var(--meta-blue)] hover:bg-blue-50 transition-colors"
                        >
                          <Plus className="w-3 h-3" />
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {audienceHint && (
                  <p className="text-xs text-blue-800 bg-blue-50 border border-blue-100 rounded-lg px-2.5 py-2 mt-2">
                    {audienceHint}
                  </p>
                )}
                {!audienceHint && (
                  <p className="text-xs text-[var(--muted)] mt-1">
                    Prefills from your store website. Click suggestions like Meta Ads Manager, or type your own.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Step 2: Budget */}
          {step === 2 && (
            <div className="meta-card p-6 space-y-5">
              <div className="flex items-center gap-2">
                <IndianRupee className="w-5 h-5 text-[var(--meta-blue)]" />
                <h2 className="font-semibold text-lg">Budget &amp; schedule</h2>
              </div>
              <div className="flex gap-2">
                {(['daily', 'lifetime'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setBudgetType(t)}
                    className={`flex-1 py-2.5 rounded-lg text-sm font-medium border transition-colors ${
                      budgetType === t
                        ? 'border-[var(--meta-blue)] bg-blue-50 text-[var(--meta-blue)]'
                        : 'border-[var(--border)]'
                    }`}
                  >
                    {t === 'daily' ? 'Daily budget' : 'Lifetime budget'}
                  </button>
                ))}
              </div>
              <div>
                <label className="label">Amount (₹)</label>
                <input type="number" className="input" min={100} step={50} value={budget} onChange={(e) => setBudget(e.target.value)} />
                <p className="text-xs text-[var(--muted)] mt-1">Minimum ₹100</p>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="label flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" /> Start date
                  </label>
                  <input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </div>
                <div>
                  <label className="label">End date (optional)</label>
                  <input type="date" className="input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              </div>
              <div>
                <label className="label flex items-center gap-1.5">
                  <LayoutGrid className="w-3.5 h-3.5" /> Placements
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['fb_feed', 'Facebook Feed'],
                      ['ig_feed', 'Instagram Feed'],
                      ['stories', 'Stories'],
                      ['reels', 'Reels'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => togglePlacement(key)}
                      className={`py-2.5 px-3 rounded-lg text-sm font-medium border text-left transition-colors ${
                        placements[key]
                          ? 'border-[var(--meta-blue)] bg-blue-50 text-[var(--meta-blue)]'
                          : 'border-[var(--border)] text-[var(--muted)]'
                      }`}
                    >
                      {placements[key] && <Check className="w-3.5 h-3.5 inline mr-1" />}
                      {label}
                    </button>
                  ))}
                </div>
                {(placements.reels || placements.stories) && (
                  <p className="mt-2 text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2">
                    Reels/Stories need a <strong>9:16 Stories or Video</strong> creative. Square Feed
                    images will crop the product. On the Ads step, select Stories/Video — or turn
                    Reels off. Soft audio is added when you regenerate a Video creative on{' '}
                    <strong>/ads</strong>.
                  </p>
                )}
              </div>
              <div>
                <label className="label">Website / Shopify URL</label>
                <input
                  type="url"
                  className="input"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://yourstore.myshopify.com"
                />
                <p className="text-xs text-[var(--muted)] mt-1">
                  Website traffic only — people click the ad and land on your store (not WhatsApp).
                </p>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">CTA button</label>
                  <select className="input" value={cta} onChange={(e) => setCta(e.target.value)}>
                    {META_CTA_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">Link description (optional)</label>
                  <input className="input" maxLength={30} value={linkDescription} onChange={(e) => setLinkDescription(e.target.value)} placeholder="Free shipping" />
                </div>
              </div>
            </div>
          )}

          {/* Step 3: Creatives */}
          {step === 3 && (
            <div className="meta-card p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-[var(--meta-blue)]" />
                <h2 className="font-semibold text-lg">
                  Select creatives ({selectedAds.length}/{approvedAds.length})
                </h2>
              </div>
              {(placements.reels || placements.stories) &&
                !approvedAds.some(
                  (ad) =>
                    selectedAds.includes(ad.id) &&
                    (ad.ad_format === 'stories' || ad.ad_format === 'video')
                ) && (
                  <p className="text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2">
                    No 9:16 Stories/Video selected while Reels/Stories placements are on — product
                    will look cropped. Select a Stories or Video creative below (regenerate on /ads
                    if you only have Feed images).
                  </p>
                )}
              <div className="space-y-2 max-h-[480px] overflow-y-auto">
                {approvedAds.map((ad) => {
                  const selected = selectedAds.includes(ad.id);
                  const format = META_AD_FORMATS[ad.ad_format as keyof typeof META_AD_FORMATS];
                  return (
                    <button
                      key={ad.id}
                      type="button"
                      onClick={() => {
                        setPreviewAdId(ad.id);
                        if (!selected) toggleAd(ad.id);
                      }}
                      className={`w-full flex gap-3 p-3 rounded-xl border-2 text-left transition-all ${
                        selected
                          ? 'border-[var(--meta-green)] bg-green-50/50'
                          : 'border-[var(--border)] opacity-70 hover:opacity-100'
                      } ${previewAdId === ad.id ? 'ring-2 ring-[var(--meta-blue)]/40' : ''}`}
                    >
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-gray-100 shrink-0">
                        {ad.image_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={ad.image_url} alt="" className="w-full h-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">
                            {format?.shortLabel || 'Image'}
                            {(ad.media_payload?.cards?.length || 0) >= 2
                              ? ` · ${ad.media_payload?.cards?.length} cards`
                              : ''}
                          </span>
                          {selected && <Check className="w-3.5 h-3.5 text-[var(--meta-green)]" />}
                        </div>
                        <p className="text-sm font-medium truncate mt-0.5">
                          {ad.headline || `Variant #${ad.variant_number}`}
                        </p>
                        <p className="text-xs text-[var(--muted)] line-clamp-2">{ad.copy_text}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 4: Review */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="meta-card p-6">
                <div className="flex items-center gap-2 mb-4">
                  <Eye className="w-5 h-5 text-[var(--meta-blue)]" />
                  <h2 className="font-semibold text-lg">Review your campaign</h2>
                </div>
                <dl className="grid sm:grid-cols-2 gap-3 text-sm">
                  <div><dt className="text-[var(--muted)]">Objective</dt><dd className="font-medium">{CAMPAIGN_OBJECTIVES.find((o) => o.value === objective)?.label}</dd></div>
                  <div><dt className="text-[var(--muted)]">Budget</dt><dd className="font-medium">{formatCurrency(Number(budget))}{budgetType === 'daily' ? '/day' : ' total'}</dd></div>
                  <div><dt className="text-[var(--muted)]">Audience</dt><dd className="font-medium">India · {ageMin}–{ageMax} · {gender === 'ALL' ? 'All genders' : gender}</dd></div>
                  <div><dt className="text-[var(--muted)]">Creatives</dt><dd className="font-medium">{selectedAds.length} selected</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Destination</dt><dd className="font-medium truncate">{websiteUrl}</dd></div>
                </dl>
              </div>
              <ValidationChecklist
                items={validation?.items || []}
                loading={validating}
                andromeda={validation?.andromeda}
              />
            </div>
          )}

          {/* Step 5: Launch */}
          {step === 5 && (
            <div className="meta-card p-6 space-y-5 text-center">
              <Rocket className="w-12 h-12 text-[var(--meta-blue)] mx-auto" />
              <h2 className="font-semibold text-xl">
                {lastLaunchMetaSynced ? 'Ready to launch' : 'Draft saved'}
              </h2>
              <p className="text-sm text-[var(--muted)] max-w-sm mx-auto">
                {lastLaunchMetaSynced ? (
                  <>
                    AdForge created the full Meta tree:{' '}
                    <strong>Campaign → Ad set → Ad</strong> (with your page, image, copy, and store
                    URL), all matching what your team builds manually. Status is{' '}
                    <strong>PAUSED</strong> until you Confirm — then Campaign, Ad set, and Ads turn{' '}
                    <strong>ACTIVE</strong> so you can preview in Ads Manager.
                  </>
                ) : (
                  <>
                    Local draft is saved
                    {lastLaunchMetaError
                      ? `. Meta sync failed: ${lastLaunchMetaError.slice(0, 160)}. Fix the Meta account issue (e.g. cancel pending closure), then Create again — AdForge will not leave empty campaign/ad sets.`
                      : '. Connect Meta or Confirm to publish when ready.'}
                  </>
                )}
              </p>
              <p className="text-xs text-[var(--muted)] mb-6 max-w-md mx-auto">
                You should not need to click “Create ad” in Ads Manager — AdForge fills identity,
                creative, and website destination automatically.
              </p>
              {lastLaunchedId && (
                <button
                  type="button"
                  className="btn-primary inline-flex items-center gap-2 mx-auto"
                  onClick={() => handleConfirm(lastLaunchedId)}
                  disabled={confirming === lastLaunchedId}
                >
                  {confirming === lastLaunchedId ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Rocket className="w-4 h-4" />
                  )}
                  Confirm &amp; Go Live
                </button>
              )}
            </div>
          )}

          {/* Navigation */}
          {step < 5 && (
            <div className="flex justify-between gap-3 pt-2">
              <button
                type="button"
                className="btn-secondary flex items-center gap-1"
                onClick={prevStep}
                disabled={step === 0}
              >
                <ChevronLeft className="w-4 h-4" /> Back
              </button>
              {step < 4 ? (
                <button type="button" className="btn-primary flex items-center gap-1" onClick={nextStep}>
                  Continue <ChevronRight className="w-4 h-4" />
                </button>
              ) : editingId ? (
                <button
                  type="button"
                  className="btn-primary flex items-center gap-2"
                  onClick={handleSaveEdit}
                  disabled={savingEdit}
                >
                  {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Pencil className="w-4 h-4" />}
                  Save changes
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => handleLaunch(true)}
                    disabled={launching}
                  >
                    Save draft
                  </button>
                  <button
                    type="button"
                    className="btn-primary flex items-center gap-2"
                    onClick={() => handleLaunch(false)}
                    disabled={launching || (validation !== null && !validation.can_launch)}
                  >
                    {launching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                    Create on Meta
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Preview sidebar */}
        <div className="lg:col-span-2">
          <div className="meta-card p-5 sticky top-24">
            <p className="text-xs font-semibold text-[var(--muted)] uppercase tracking-wide mb-1">
              Live preview
            </p>
            <p className="text-[11px] text-[var(--muted)] mb-4">
              Replica of Facebook / Instagram — switches with the creative you select
            </p>
            <FacebookAdPreview
              headline={previewAd?.headline || undefined}
              primaryText={previewAd?.copy_text}
              imageUrl={previewImageUrl(previewAd)}
              cta={cta}
              preferredFormat={previewFormat}
              adFormatLabel={previewFormatMeta?.shortLabel || previewAd?.ad_format || undefined}
              isVerticalNineSixteen={
                previewAd?.ad_format === 'stories' ||
                previewAd?.ad_format === 'video' ||
                (previewAd?.media_payload as { aspect?: string } | undefined)?.aspect === '9:16'
              }
              feedAspect={
                (previewAd?.media_payload as { aspect?: string } | undefined)?.aspect === '4:5'
                  ? '4:5'
                  : (previewAd?.media_payload as { aspect?: string } | undefined)?.aspect === '1:1'
                    ? '1:1'
                    : undefined
              }
              carouselCards={(previewAd?.media_payload?.cards || [])
                .filter((card) => card.image_url)
                .map((card) => ({
                  image_url: /^https?:\/\//i.test(card.image_url)
                    ? `/api/ads/product-image?src=${encodeURIComponent(card.image_url)}`
                    : card.image_url,
                  headline: card.headline,
                }))}
              hasAudio={Boolean(
                (previewAd?.media_payload as { has_audio?: boolean } | undefined)?.has_audio
              )}
              pageName={
                metaPageName ||
                (typeof previewAd?.headline === 'string' &&
                (previewAd.headline.includes('·') || previewAd.headline.includes('-'))
                  ? previewAd.headline.split(/[·\-]/)[0]?.trim()
                  : null) ||
                (previewAd?.media_payload as { product_name?: string } | undefined)?.product_name
                  ?.split('|')[0]
                  ?.trim() ||
                'Your Brand'
              }
              linkDisplay={
                websiteUrl
                  ? (() => {
                      try {
                        return new URL(websiteUrl).hostname;
                      } catch {
                        return websiteUrl;
                      }
                    })()
                  : undefined
              }
            />
            {squareIds.length > 1 && squareIds.includes(previewAd?.id || '') && (
              <div className="mt-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  className="btn-secondary text-xs py-1"
                  onClick={() => {
                    const index = squareIds.indexOf(previewAd?.id || '');
                    const next = squareIds[(index - 1 + squareIds.length) % squareIds.length];
                    setPreviewAdId(next);
                  }}
                >
                  Previous
                </button>
                <p className="text-[11px] font-semibold text-center">
                  1:1 · {squareIds.indexOf(previewAd?.id || '') + 1} of {squareIds.length}
                </p>
                <button
                  type="button"
                  className="btn-secondary text-xs py-1"
                  onClick={() => {
                    const index = squareIds.indexOf(previewAd?.id || '');
                    const next = squareIds[(index + 1) % squareIds.length];
                    setPreviewAdId(next);
                  }}
                >
                  Next
                </button>
              </div>
            )}
            <p className="mt-3 text-[10px] text-[var(--muted)] text-center leading-snug">
              {(previewAd?.media_payload?.cards?.length || 0) >= 2
                ? 'Carousel, 1:1. Card 1 is the full range. The next cards are the seven product squares. Arrows jump to the next pickle.'
                : 'This preview is a single image. A carousel shows arrows and a card count such as 1 of 8.'}
            </p>
            {selectedAds.length > 1 && (
              <p className="mt-1 text-[10px] text-[var(--muted)] text-center">
                Tip: click a Stories/Video creative on Ads step to preview without crop
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
