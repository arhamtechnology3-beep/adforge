'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { saveCampaignPrefill } from '@/lib/campaign-prefill';
import {
  loadCarouselUrlPrefill,
  saveCarouselUrlPrefill,
} from '@/lib/carousel-url-prefill';
import { audienceSuggestionFromCompetitorIntel } from '@/lib/audience-suggest';
import { CAROUSEL_URL_MAX, CAROUSEL_URL_MIN } from '@/lib/carousel-limits';
import StoryFillImage from '@/components/ads/StoryFillImage';
import StoriesPhoneChrome from '@/components/ads/StoriesPhoneChrome';
import {
  Sparkles,
  Check,
  Pencil,
  Loader2,
  Image as ImageIcon,
  LayoutGrid,
  Smartphone,
  Clapperboard,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Swords,
  ShieldCheck,
  ExternalLink,
  Eye,
  Radio,
  Flame,
  CheckCircle2,
  Rocket,
  Info,
  Plus,
  Trash2,
  RotateCcw,
  Copy,
  AlertTriangle,
} from 'lucide-react';
import type { CompetitorIntel, MetaAdLibraryAd } from '@/lib/ai';
import { performanceBadgeClass } from '@/lib/ad-performance';
import { normalizeCreativeUrl } from '@/lib/app-url';
import { META_AD_FORMATS, type MetaAdFormat } from '@/lib/creatives';
import type { AdFormat, GeneratedAd } from '@/types/database';
import { Step2Studio } from '@/components/ads/Step2Studio';

const FORMAT_FILTERS: { id: 'all' | MetaAdFormat; label: string; icon: typeof ImageIcon }[] = [
  { id: 'all', label: 'All formats', icon: LayoutGrid },
  { id: 'single_image', label: 'Image', icon: ImageIcon },
  { id: 'carousel', label: 'Carousel', icon: LayoutGrid },
  { id: 'stories', label: 'Stories', icon: Smartphone },
  { id: 'video', label: 'Video', icon: Clapperboard },
];

type StudioProduct = {
  id: string;
  brand_name: string;
  product_name: string;
  primary_packshot: string | null;
  is_approved: boolean;
  is_active: boolean;
};

function normalizeLoadedAd(ad: GeneratedAd): GeneratedAd {
  const payload = ad.media_payload;
  return {
    ...ad,
    image_url: ad.image_url ? normalizeCreativeUrl(ad.image_url) : ad.image_url,
    media_payload: payload
      ? {
          ...payload,
          cards: payload.cards?.map((c) => ({
            ...c,
            image_url: normalizeCreativeUrl(c.image_url),
          })),
          frames: payload.frames?.map((f) => ({
            ...f,
            image_url: normalizeCreativeUrl(f.image_url),
          })),
        }
      : payload,
  };
}

function normalizeFormat(ad: GeneratedAd): MetaAdFormat {
  const f = ad.ad_format as MetaAdFormat | undefined;
  if (f && META_AD_FORMATS[f]) return f;
  try {
    const url = ad.image_url || '';
    const fromQuery = new URL(url, 'http://localhost').searchParams.get('ad_format') as MetaAdFormat | null;
    if (fromQuery && META_AD_FORMATS[fromQuery]) return fromQuery;
    if (url.includes('format=story_9x16')) return 'stories';
  } catch {
    /* ignore */
  }
  return 'single_image';
}

/** Load competitor creatives directly when possible — dev proxy often lacks DNS for fbcdn. */
function competitorMediaSrc(url: string): string {
  if (!url) return '';
  if (url.startsWith('https://') || url.startsWith('http://')) return url;
  return `/api/competitor-media/proxy?url=${encodeURIComponent(url)}`;
}

function sameOriginPreviewUrl(raw: string, padAspect?: '9:16' | '4:5' | '1:1'): string {
  if (!raw) return '';
  if (raw.startsWith('data:') || raw.startsWith('blob:')) return raw;
  if (raw.startsWith('/api/ads/product-image')) {
    if (!padAspect || raw.includes('pad=')) return raw;
    const join = raw.includes('?') ? '&' : '?';
    return `${raw}${join}pad=${encodeURIComponent(padAspect)}`;
  }
  if (/^https?:\/\//i.test(raw)) {
    const pad = padAspect ? `&pad=${encodeURIComponent(padAspect)}` : '';
    return `/api/ads/product-image?src=${encodeURIComponent(raw)}${pad}`;
  }
  // Any same-origin path (/uploads, /api/ads/creative, etc.)
  if (padAspect && raw.startsWith('/')) {
    if (typeof window !== 'undefined') {
      const absolute = `${window.location.origin}${raw}`;
      return `/api/ads/product-image?src=${encodeURIComponent(absolute)}&pad=${encodeURIComponent(padAspect)}`;
    }
  }
  return raw;
}

function previewSourceForFill(raw: string): string {
  if (!raw) return '';
  if (raw.startsWith('data:') || raw.startsWith('blob:')) return raw;
  const unwrapped = unwrapForPreview(raw);
  if (/^https?:\/\//i.test(unwrapped)) {
    return `/api/ads/product-image?src=${encodeURIComponent(unwrapped)}`;
  }
  if (unwrapped.startsWith('/') && typeof window !== 'undefined') {
    return `/api/ads/product-image?src=${encodeURIComponent(
      `${window.location.origin}${unwrapped}`
    )}`;
  }
  return unwrapped || raw;
}

function unwrapForPreview(url: string): string {
  if (!url.includes('/api/ads/product-image')) return url;
  try {
    const parsed = url.startsWith('http') ? new URL(url) : new URL(url, 'http://localhost');
    return parsed.searchParams.get('src') || url;
  } catch {
    return url;
  }
}

function CreativePreview({
  url,
  variant,
  aspect = 'square',
  fallbackUrl,
  fallbackUrls,
  onHardFail,
}: {
  url: string;
  variant: number;
  aspect?: 'square' | 'story';
  fallbackUrl?: string | null;
  fallbackUrls?: string[];
  onHardFail?: () => void;
}) {
  const candidates = [
    url,
    fallbackUrl || '',
    ...(fallbackUrls || []),
  ]
    .map((value) => sameOriginPreviewUrl(value, aspect === 'story' ? '9:16' : undefined))
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index);

  const primary = candidates[0] || '';
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [activeUrl, setActiveUrl] = useState(primary);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    setCandidateIndex(0);
    setActiveUrl(candidates[0] || '');
    setStatus('loading');
    const t = window.setTimeout(() => {
      setStatus((s) => (s === 'loading' ? 'error' : s));
    }, 25000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset when source list identity changes
  }, [candidates.join('|')]);

  const tryNextCandidate = () => {
    const next = candidateIndex + 1;
    if (next < candidates.length) {
      setCandidateIndex(next);
      setActiveUrl(candidates[next]!);
      setStatus('loading');
      return true;
    }
    return false;
  };

  return (
    <div
      className={`relative overflow-hidden ${
        aspect === 'story'
          ? 'absolute inset-0 h-full w-full bg-black'
          : 'aspect-square w-full bg-[#f3f4f6]'
      }`}
      style={
        aspect === 'story'
          ? undefined
          : {
              backgroundImage:
                'linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)',
              backgroundSize: '16px 16px',
              backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
            }
      }
    >
      {candidates[1] && candidates[1] !== activeUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={candidates[1]}
          alt=""
          className="absolute inset-0 z-0 h-full w-full object-cover p-0 opacity-70"
          aria-hidden
        />
      ) : null}

      {status !== 'ready' && (
        <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-3 bg-white/75 backdrop-blur-[1px] px-4 text-center">
          {status === 'loading' ? (
            <>
              <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden />
              <div className="space-y-1">
                <p className="text-sm font-medium text-ink">Rendering creative…</p>
                <p className="text-[11px] text-muted">
                  {aspect === 'story'
                    ? 'Filling 9:16 Stories frame…'
                    : 'Composing packshot for Meta preview'}
                </p>
              </div>
              <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />
              </div>
            </>
          ) : (
            <>
              <AlertTriangle className="h-7 w-7 text-amber-600" aria-hidden />
              <p className="text-xs text-muted">Creative failed — click Regenerate or Visual</p>
            </>
          )}
        </div>
      )}

      {aspect === 'story' && activeUrl ? (
        <StoryFillImage
          key={activeUrl}
          src={previewSourceForFill(url) || previewSourceForFill(fallbackUrl || '') || activeUrl}
          alt={`Meta creative ${variant}`}
          className={`z-[1] transition-opacity duration-300 ${
            status === 'ready' ? 'opacity-100' : 'opacity-0'
          }`}
          onReady={() => setStatus('ready')}
          onError={() => {
            if (tryNextCandidate()) return;
            onHardFail?.();
            setStatus('error');
          }}
        />
      ) : activeUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={activeUrl}
          src={activeUrl}
          alt={`Meta creative ${variant}`}
          className={`absolute inset-0 z-[1] h-full w-full object-contain transition-opacity duration-300 ${
            status === 'ready' ? 'opacity-100' : 'opacity-0'
          }`}
          loading="eager"
          onLoad={(event) => {
            try {
              const img = event.currentTarget;
              const probe = document.createElement('canvas');
              probe.width = 32;
              probe.height = 32;
              const probeCtx = probe.getContext('2d', { willReadFrequently: true });
              if (!probeCtx) {
                setStatus('ready');
                return;
              }
              // Dark probe so fully-transparent cutouts read as empty.
              probeCtx.fillStyle = '#111111';
              probeCtx.fillRect(0, 0, 32, 32);
              probeCtx.drawImage(img, 0, 0, 32, 32);
              const sample = probeCtx.getImageData(0, 0, 32, 32).data;
              let visible = 0;
              for (let i = 0; i < sample.length; i += 4) {
                const luma = (sample[i] + sample[i + 1] + sample[i + 2]) / 3;
                if (sample[i + 3] > 24 && luma > 22) visible += 1;
              }
              if (visible < 8) {
                // Try restoring wiped alpha (RGB present, alpha 0).
                const full = document.createElement('canvas');
                full.width = img.naturalWidth || 512;
                full.height = img.naturalHeight || 512;
                const fullCtx = full.getContext('2d');
                if (fullCtx) {
                  fullCtx.drawImage(img, 0, 0);
                  const pixels = fullCtx.getImageData(0, 0, full.width, full.height);
                  let colorful = 0;
                  for (let i = 0; i < pixels.data.length; i += 4) {
                    const luma =
                      (pixels.data[i] + pixels.data[i + 1] + pixels.data[i + 2]) / 3;
                    if (luma > 8 && luma < 252) colorful += 1;
                    pixels.data[i + 3] = 255;
                  }
                  if (colorful > full.width * full.height * 0.02) {
                    fullCtx.putImageData(pixels, 0, 0);
                    setActiveUrl(full.toDataURL('image/png'));
                    setStatus('ready');
                    return;
                  }
                }
                if (tryNextCandidate()) return;
                onHardFail?.();
                // Soft-fail: keep checkerboard underlay rather than a hard error when possible.
                setStatus(candidates.length > 1 ? 'ready' : 'error');
                return;
              }
            } catch {
              /* same-origin proxy handles most cases */
            }
            setStatus('ready');
          }}
          onError={() => {
            if (tryNextCandidate()) return;
            onHardFail?.();
            setStatus('error');
          }}
        />
      ) : null}
    </div>
  );
}

function CarouselPreview({ ad }: { ad: GeneratedAd }) {
  const cards = ad.media_payload?.cards || [];
  const packshot = ad.media_payload?.primary_packshot || null;
  const firstGoodIdx = Math.max(
    0,
    cards.findIndex((card) => {
      const url = card.image_url || '';
      return (
        Boolean(url) &&
        !/\/normalized\//i.test(url) &&
        !/-cutout\.png/i.test(url) &&
        !/product-assets\//i.test(unwrapForPreview(url))
      );
    })
  );
  const [idx, setIdx] = useState(firstGoodIdx >= 0 ? firstGoodIdx : 0);

  useEffect(() => {
    setIdx(firstGoodIdx >= 0 ? firstGoodIdx : 0);
  }, [ad.id, firstGoodIdx]);

  if (cards.length === 0 && (ad.image_url || packshot)) {
    return (
      <CreativePreview
        url={ad.image_url || packshot || ''}
        fallbackUrl={packshot}
        variant={ad.variant_number}
      />
    );
  }

  const card = cards[idx];
  const cardLink = card?.link || card?.product_url;

  return (
    <div className="relative">
      {card && (
        <CreativePreview
          key={`${ad.id}-${idx}-${card.image_url || 'none'}`}
          url={card.image_url || packshot || ad.image_url || ''}
          fallbackUrl={
            cards.find((item, index) => index !== idx && item.image_url)?.image_url ||
            packshot ||
            ad.image_url ||
            null
          }
          variant={ad.variant_number}
          onHardFail={() => {
            const nextGood = cards.findIndex(
              (item, index) =>
                index > idx &&
                Boolean(item.image_url) &&
                item.image_url !== card.image_url
            );
            const wrapGood =
              nextGood >= 0
                ? nextGood
                : cards.findIndex(
                    (item, index) =>
                      index < idx &&
                      Boolean(item.image_url) &&
                      item.image_url !== card.image_url
                  );
            if (wrapGood >= 0) setIdx(wrapGood);
          }}
        />
      )}
      <div className="absolute bottom-3 left-0 right-0 flex items-center justify-center gap-2 z-10">
        <button
          type="button"
          className="p-1.5 rounded-full bg-black/50 text-white"
          onClick={() => setIdx((i) => (i - 1 + cards.length) % cards.length)}
          aria-label="Previous card"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="flex gap-1">
          {cards.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`w-1.5 h-1.5 rounded-full ${i === idx ? 'bg-white' : 'bg-white/40'}`}
              onClick={() => setIdx(i)}
              aria-label={`Card ${i + 1}`}
            />
          ))}
        </div>
        <button
          type="button"
          className="p-1.5 rounded-full bg-black/50 text-white"
          onClick={() => setIdx((i) => (i + 1) % cards.length)}
          aria-label="Next card"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <p className="absolute top-2 left-2 z-10 text-[10px] font-semibold uppercase tracking-wide bg-black/55 text-white px-2 py-1 rounded">
        Card {idx + 1}/{cards.length}
      </p>
      {(card?.headline || cardLink) && (
        <div className="absolute top-2 right-2 z-10 max-w-[60%] rounded bg-black/55 px-2 py-1 text-right text-[10px] text-white">
          {card?.headline && <p className="font-semibold leading-tight">{card.headline}</p>}
          {cardLink && (
            <a
              href={cardLink}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 inline-flex items-center gap-1 underline opacity-90"
            >
              Shop Now <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function VeoVideoPreview({
  url,
  aspect,
  poster,
  pageName,
  headline,
}: {
  url: string;
  aspect?: string;
  poster?: string | null;
  pageName?: string | null;
  headline?: string | null;
}) {
  const [failed, setFailed] = useState(false);
  const isStory = aspect === '9:16' || !aspect;

  if (failed || !url) {
    const preview = (
      <CreativePreview
        url={poster || url}
        fallbackUrl={poster}
        variant={1}
        aspect={isStory ? 'story' : 'square'}
      />
    );
    return isStory ? (
      <StoriesPhoneChrome pageName={pageName || 'Your Page'} headline={headline} badge="Video · as on IG/FB">
        {preview}
      </StoriesPhoneChrome>
    ) : (
      preview
    );
  }

  const media = (
    <div className={isStory ? 'absolute inset-0 bg-black' : 'relative aspect-square w-full bg-black'}>
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt=""
          className="absolute inset-0 z-0 h-full w-full object-cover opacity-90"
          aria-hidden
        />
      ) : null}
      <video
        src={url}
        poster={poster || undefined}
        className="absolute inset-0 z-[1] h-full w-full object-cover"
        muted
        playsInline
        autoPlay
        loop
        onError={() => setFailed(true)}
        onLoadedMetadata={(event) => {
          const duration = event.currentTarget.duration;
          if (!Number.isFinite(duration) || duration <= 0.05) setFailed(true);
        }}
      />
    </div>
  );

  if (!isStory) return media;

  return (
    <StoriesPhoneChrome pageName={pageName || 'Your Page'} headline={headline} badge="Video · as on IG/FB">
      {media}
    </StoriesPhoneChrome>
  );
}

function VideoPreview({ ad }: { ad: GeneratedAd }) {
  const videoUrl = ad.media_payload?.video_url;
  const poster =
    ad.media_payload?.poster_url ||
    ad.media_payload?.primary_packshot ||
    ad.media_payload?.frames?.[0]?.image_url ||
    ad.image_url ||
    null;
  if (videoUrl && /\.mp4(\?|$)/i.test(videoUrl)) {
    return (
      <VeoVideoPreview
        url={videoUrl}
        aspect={ad.media_payload?.aspect || '9:16'}
        poster={poster}
        pageName={null}
        headline={ad.headline}
      />
    );
  }
  return <SlideshowVideoPreview ad={ad} />;
}

function SlideshowVideoPreview({ ad }: { ad: GeneratedAd }) {
  const frames = ad.media_payload?.frames || [];
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const frameDuration = frames[idx]?.duration_ms || 2200;

  useEffect(() => {
    if (!playing || frames.length === 0) return;
    const t = window.setTimeout(() => {
      setIdx((i) => (i + 1) % frames.length);
    }, frameDuration);
    return () => window.clearTimeout(t);
  }, [playing, idx, frames.length, frameDuration]);

  if (frames.length === 0 && (ad.image_url || ad.media_payload?.primary_packshot)) {
    return (
      <StoriesPhoneChrome
        pageName={'Your Page'}
        headline={ad.headline}
        badge="Video · as on IG/FB"
      >
        <CreativePreview
          url={ad.image_url || ad.media_payload?.primary_packshot || ''}
          fallbackUrl={ad.media_payload?.primary_packshot}
          variant={ad.variant_number}
          aspect="story"
        />
      </StoriesPhoneChrome>
    );
  }

  const frame = frames[idx];
  const frameFallbacks = frames
    .map((item) => item.image_url || '')
    .filter((url, index) => Boolean(url) && index !== idx);
  return (
    <StoriesPhoneChrome
      pageName={'Your Page'}
      headline={ad.headline}
      badge={`Video · ${idx + 1}/${frames.length}`}
    >
      {frame && (
        <CreativePreview
          key={`${ad.id}-${idx}`}
          url={frame.image_url || ad.media_payload?.primary_packshot || ''}
          fallbackUrl={ad.media_payload?.primary_packshot}
          fallbackUrls={frameFallbacks}
          variant={ad.variant_number}
          aspect="story"
          onHardFail={() => {
            const next = frames.findIndex(
              (item, index) => index !== idx && Boolean(item.image_url)
            );
            if (next >= 0) setIdx(next);
          }}
        />
      )}
      <button
        type="button"
        className="absolute bottom-20 right-3 z-30 p-2 rounded-full bg-black/55 text-white"
        onClick={() => setPlaying((p) => !p)}
        aria-label={playing ? 'Pause' : 'Play'}
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </button>
    </StoriesPhoneChrome>
  );
}

function AdMedia({ ad }: { ad: GeneratedAd }) {
  const format = normalizeFormat(ad);
  const packshot = ad.media_payload?.primary_packshot || null;
  if (format === 'carousel') return <CarouselPreview ad={ad} />;
  if (format === 'video') return <VideoPreview ad={ad} />;
  if (format === 'stories') {
    return (
      <StoriesPhoneChrome
        pageName={'Your Page'}
        headline={ad.headline}
        badge="Stories · as on IG/FB"
      >
        <CreativePreview
          url={ad.image_url || packshot || ''}
          fallbackUrl={packshot}
          variant={ad.variant_number}
          aspect="story"
        />
      </StoriesPhoneChrome>
    );
  }
  return (
    <CreativePreview
      url={ad.image_url || packshot || ''}
      fallbackUrl={packshot}
      variant={ad.variant_number}
    />
  );
}

export default function AdsPage() {
  const router = useRouter();
  const [campaignInputId, setCampaignInputId] = useState<string | null>(null);
  const [storeWebsiteUrl, setStoreWebsiteUrl] = useState<string | null>(null);
  const [ads, setAds] = useState<GeneratedAd[]>([]);
  const [competitorIntel, setCompetitorIntel] = useState<CompetitorIntel[]>([]);
  const [compTab, setCompTab] = useState<'strategy' | 'meta_ads'>('meta_ads');
  const [activeStep, setActiveStep] = useState<
    'step1_select_competitor' | 'step2_our_counter_ads'
  >('step1_select_competitor');
  const [selectedCompetitorAdIds, setSelectedCompetitorAdIds] = useState<string[]>([]);
  const [selectedLibraryAds, setSelectedLibraryAds] = useState<MetaAdLibraryAd[]>([]);
  const [loadingLiveMeta, setLoadingLiveMeta] = useState(false);
  const [liveMetaFetched, setLiveMetaFetched] = useState(false);
  const [liveMetaError, setLiveMetaError] = useState<string | null>(null);
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualForm, setManualForm] = useState({
    headline: '',
    copy_text: '',
    image_url: '',
    ad_format: 'single_image' as MetaAdFormat,
  });
  const [editForm, setEditForm] = useState<{
    id: string;
    headline: string;
    copy_text: string;
    image_url: string;
    ad_format: MetaAdFormat;
    cards: Array<{ image_url: string; link: string; headline: string }>;
    bulk_urls: string;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null); // eslint-disable-line @typescript-eslint/no-unused-vars
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formatFilter, setFormatFilter] = useState<'all' | MetaAdFormat>('all');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [products, setProducts] = useState<StudioProduct[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [language, setLanguage] = useState('English');
  const [tone, setTone] = useState('Trustworthy');
  const [variantCount, setVariantCount] = useState(3);
  const [desiredFormats, setDesiredFormats] = useState<MetaAdFormat[]>([
    'single_image',
    'carousel',
    'stories',
    'video',
  ]);
  const [carouselProductUrls, setCarouselProductUrls] = useState('');
  const [carouselHook, setCarouselHook] = useState('');
  const [carouselOverlays, setCarouselOverlays] = useState('');
  const [carouselReels, setCarouselReels] = useState(true);
  const [reelsAudio, setReelsAudio] = useState(true);
  const [resolvingCarousel, setResolvingCarousel] = useState(false);
  const [carouselPreviewNote, setCarouselPreviewNote] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [qualityFilter, setQualityFilter] = useState<'all' | 'valid' | 'flagged'>('all');
  const [productFilter, setProductFilter] = useState('all');
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [generatingProgress, setGeneratingProgress] = useState({ step: 0, total: 4, label: '' });
  const [andromedaPreview, setAndromedaPreview] = useState<{
    score: number;
    grade: string;
    ready: boolean;
    canLaunch: boolean;
    summary: string;
  } | null>(null);

  function goToCampaignLaunch(adsList: MetaAdLibraryAd[] = selectedLibraryAds) {
    const platforms = new Set(
      adsList.flatMap((a) => (a.publisher_platforms || []).map((p) => p.toLowerCase()))
    );
    const ctaRaw = (adsList[0]?.cta || 'SHOP_NOW').toUpperCase().replace(/\s+/g, '_');
    const allowed = ['SHOP_NOW', 'ORDER_NOW', 'LEARN_MORE', 'SIGN_UP', 'GET_OFFER', 'BUY_NOW'];
    const hooks = adsList
      .map((a) => a.headline || a.primary_text?.slice(0, 60))
      .filter(Boolean)
      .slice(0, 3);
    const hasWinner = adsList.some((a) => a.performance_rating === 'WINNER');
    const competitorBrand =
      competitorIntel.find((c) =>
        (c.live_meta_ads || []).some((x) => adsList.some((a) => a.id === x.id))
      )?.brand ||
      competitorIntel[0]?.brand ||
      'Competitor';
    const strategyHooks = competitorIntel
      .flatMap((c) => [c.hook, c.counterAngle, c.positioning].filter(Boolean))
      .map((h) => String(h).slice(0, 40))
      .filter(Boolean)
      .slice(0, 4);
    const audience = audienceSuggestionFromCompetitorIntel({
      brandName: null,
      websiteUrl: storeWebsiteUrl,
      category: storeWebsiteUrl ? null : 'pickles',
      competitors: competitorIntel.map((c) => ({
        brand: c.brand,
        hook: c.hook,
        counterAngle: c.counterAngle,
        positioning: c.positioning,
        live_meta_ads: c.live_meta_ads,
      })),
      selectedAds: adsList.map((a) => ({
        headline: a.headline,
        primary_text: a.primary_text,
        target_locations: a.target_locations,
      })),
    });
    void strategyHooks;
    const launchAssets = ads.filter(
      (ad) =>
        ad.status === 'approved' &&
        ad.media_payload?.quality_valid !== false &&
        (!!ad.media_payload?.video_url ||
          (!!ad.image_url && !ad.image_url.includes('/api/ads/creative')))
    );
    if (!launchAssets.length) {
      alert('Approve at least one fully rendered, valid creative before launching.');
      return;
    }

    // Name, CTA and link copy come from our own approved creatives; competitor headlines
    // (e.g. "As seen on Shark Tank") must never end up on this brand's ad.
    const ownBrand = products.find(
      (product) => product.id === launchAssets[0]?.media_payload?.product_id
    )?.brand_name;
    const story = launchAssets.find((ad) => ad.media_payload?.carousel_story)?.media_payload
      ?.carousel_story;
    const salesName = `Sales · ${ownBrand || `from ${competitorBrand}`} · ${new Date().toLocaleDateString('en-IN')}`;
    const ownLinkDescription = story?.benefits?.length
      ? story.benefits.join(' · ').slice(0, 120)
      : ownBrand
        ? `Order online from ${ownBrand}`
        : null;

    saveCampaignPrefill({
      fromAds: true,
      templateId: 'subscriber-sales',
      playbook: 'subscriber-sales',
      competitorBrand,
      name: hasWinner ? `${salesName} (winner pack)` : salesName,
      objective: 'OUTCOME_SALES',
      budget: hasWinner ? 3500 : 1500,
      budget_type: 'daily',
      // Story carousels end on a "Shop Now" card and the copy says "Tap Shop Now".
      cta: story ? 'SHOP_NOW' : allowed.includes(ctaRaw) ? ctaRaw : 'SHOP_NOW',
      link_description:
        ownLinkDescription ||
        (hooks.length ? hooks.join(' · ').slice(0, 120) : `Shop now — strategy inspired by ${competitorBrand}`),
      age_min: 21,
      age_max: 55,
      gender: 'ALL',
      locations: audience.citiesCsv,
      interests: audience.interestsCsv,
      placements: {
        reels: platforms.has('instagram') || platforms.size === 0,
        ig_feed: platforms.has('instagram') || platforms.size === 0,
        fb_feed: platforms.has('facebook') || platforms.size === 0,
        stories: platforms.has('instagram') || platforms.has('facebook') || platforms.size === 0,
      },
      approvedCreativeIds: launchAssets.map((ad) => ad.id),
      creativeAssets: launchAssets.map((ad) => ({
        id: ad.id,
        format: normalizeFormat(ad),
        imageUrl: ad.image_url,
        videoUrl: ad.media_payload?.video_url,
      })),
    });
    router.push('/campaigns?from=ads');
  }

  useEffect(() => {
    const urls = loadCarouselUrlPrefill();
    if (urls.length >= 1) {
      setCarouselProductUrls(urls.join('\n'));
      setDesiredFormats((prev) =>
        prev.includes('carousel') ? prev : [...prev, 'carousel']
      );
      setCarouselPreviewNote(
        urls.length >= CAROUSEL_URL_MIN
          ? `Saved product URLs restored (${urls.length}) — ready for carousel.`
          : `Restored ${urls.length} URL — add ${CAROUSEL_URL_MIN - urls.length} more for carousel.`
      );
    }
  }, []);

  // Persist edits so refresh / new tab / regenerating does not wipe URLs
  useEffect(() => {
    const lines = carouselProductUrls
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    // Skip first paint empty before restore effect runs
    if (!lines.length && !loadCarouselUrlPrefill().length) return;
    saveCarouselUrlPrefill(lines);
  }, [carouselProductUrls]);

  useEffect(() => {
    setLoadError(null);
    fetch('/api/onboarding')
      .then((r) => r.json())
      .then((data) => {
        if (!data?.id) {
          setLoadError('Complete onboarding first — add your website and competitor URLs.');
          setLoading(false);
          return;
        }
        setCampaignInputId(data.id);
        if (data.website_url) setStoreWebsiteUrl(data.website_url);
        return fetch(`/api/ads/generate?campaign_input_id=${data.id}`);
      })
      .then((r) => {
        if (!r) return null;
        if (!r.ok) throw new Error('Failed to load competitor data');
        return r.json();
      })
      .then((data) => {
        if (!data) return;
        if (data?.ads) setAds(data.ads.map(normalizeLoadedAd));
        if (data?.competitor_intel) setCompetitorIntel(data.competitor_intel);
        if (data?.note && !data?.competitor_intel?.length) {
          setLoadError(data.note);
        }
        setLoading(false);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to load ads page');
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    fetch('/api/products')
      .then((response) => (response.ok ? response.json() : { products: [] }))
      .then((data) => {
        const list = (Array.isArray(data) ? data : data.products || []) as StudioProduct[];
        const approved = list.filter((product) => product.is_active && product.is_approved);
        setProducts(approved);
        setSelectedProductId((current) => current || approved[0]?.id || '');
      })
      .catch(() => setProducts([]));
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(
        window.localStorage.getItem('adforge.step1.selection') || '[]'
      );
      if (Array.isArray(saved)) setSelectedCompetitorAdIds(saved.map(String));
    } catch {
      // Ignore malformed local state.
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem(
      'adforge.step1.selection',
      JSON.stringify(selectedCompetitorAdIds)
    );
  }, [selectedCompetitorAdIds]);

  useEffect(() => {
    if (!selectedCompetitorAdIds.length || selectedLibraryAds.length) return;
    const available = competitorIntel.flatMap((item) => item.live_meta_ads || []);
    const restored = available.filter((ad) => selectedCompetitorAdIds.includes(ad.id));
    if (restored.length) setSelectedLibraryAds(restored);
  }, [competitorIntel, selectedCompetitorAdIds, selectedLibraryAds.length]);

  // Auto-fetch live Ad Library ads once we have competitors
  useEffect(() => {
    if (campaignInputId && competitorIntel.length > 0 && !liveMetaFetched && !loadingLiveMeta) {
      void fetchLiveMetaAds();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignInputId, competitorIntel.length]);

  async function fetchLiveMetaAds(force = false) {
    if (!campaignInputId) return;
    if (loadingLiveMeta) return;
    if (liveMetaFetched && !force) return;

    setLoadingLiveMeta(true);
    setLiveMetaError(null);
    try {
      const res = await fetch('/api/competitors/meta-library', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaign_input_id: campaignInputId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLiveMetaError(data.error || 'Failed to fetch Meta Ad Library ads');
        return;
      }
      if (data?.competitor_intel) {
        setCompetitorIntel(data.competitor_intel);
        setLiveMetaFetched(true);
      }
    } catch (err) {
      setLiveMetaError(String(err));
    } finally {
      setLoadingLiveMeta(false);
    }
  }

  // Auto-fetch live Library ads when Meta tab is active (manual refresh)
  useEffect(() => {
    if (
      activeStep === 'step1_select_competitor' &&
      compTab === 'meta_ads' &&
      campaignInputId &&
      competitorIntel.length > 0 &&
      !liveMetaFetched &&
      !loadingLiveMeta
    ) {
      void fetchLiveMetaAds();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStep, compTab, campaignInputId, competitorIntel.length, liveMetaFetched]);

  async function uploadMediaFile(file: File): Promise<{ url: string; is_video: boolean } | null> {
    setUploadingMedia(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/ads/media/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Upload failed');
        return null;
      }
      return { url: data.url, is_video: !!data.is_video };
    } catch (err) {
      alert(String(err));
      return null;
    } finally {
      setUploadingMedia(false);
    }
  }

  function toggleCompetitorAdSelection(ad: MetaAdLibraryAd | string) {
    if (typeof ad === 'string') {
      setSelectedCompetitorAdIds((prev) =>
        prev.includes(ad) ? prev.filter((id) => id !== ad) : [...prev, ad]
      );
      return;
    }
    setSelectedCompetitorAdIds((prev) =>
      prev.includes(ad.id) ? prev.filter((id) => id !== ad.id) : [...prev, ad.id]
    );
    setSelectedLibraryAds((prev) => {
      const exists = prev.some((a) => a.id === ad.id);
      const next = exists ? prev.filter((a) => a.id !== ad.id) : [...prev, ad];
      return next;
    });
  }

  async function handleGenerate() {
    if (!campaignInputId) return;
    if (!selectedProductId) {
      alert('Select an approved product first. Add and approve a packshot in Brand Setup.');
      return;
    }
    if (
      desiredFormats.includes('carousel') &&
      carouselProductUrls.trim() &&
      carouselProductUrls
        .split(/[\n,]+/)
        .map((u) => u.trim())
        .filter(Boolean).length < 2
    ) {
      alert('For a product-URL carousel, paste at least 2 product page URLs (one per line).');
      return;
    }

    const totalSteps = Math.max(desiredFormats.length, variantCount, 3);
    setGenerating(true);
    setGeneratingProgress({ step: 1, total: totalSteps, label: 'Preparing Meta-style creatives…' });
    setActiveStep('step2_our_counter_ads');
    const progressTimer = window.setInterval(() => {
      setGeneratingProgress((prev) => {
        const next = Math.min(prev.total, prev.step + 1);
        const labels = [
          'Writing offer & benefit hooks…',
          'Composing packshot scenes…',
          'Building feed / Stories / video variants…',
          'Running quality checks…',
        ];
        return {
          step: next,
          total: prev.total,
          label: labels[Math.min(next - 1, labels.length - 1)] || 'Finishing creatives…',
        };
      });
    }, 2200);

    const selected_ads = selectedLibraryAds.map((ad) => {
      const hostBrand =
        competitorIntel.find((c) => (c.live_meta_ads || []).some((x) => x.id === ad.id))?.brand ||
        null;
      return {
        id: ad.id,
        library_id: ad.library_id,
        primary_text: ad.primary_text,
        headline: ad.headline,
        cta: ad.cta,
        ad_format: ad.ad_format,
        media_url: ad.media_url,
        performance_rating: ad.performance_rating,
        performance_label: ad.performance_label,
        brand: hostBrand,
      };
    });

    try {
      const res = await fetch('/api/ads/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_input_id: campaignInputId,
          product_id: selectedProductId,
          generation_brief: {
            language,
            tone,
            campaign_theme: /diwali/i.test(tone) ? 'diwali' : undefined,
            variant_count: /diwali/i.test(tone) ? Math.max(4, variantCount) : variantCount,
            formats: desiredFormats,
            carousel_hook: carouselHook,
            carousel_overlays: carouselOverlays,
            carousel_reels: carouselReels,
            reels_audio: reelsAudio,
          },
          selected_ads,
          selected_competitor_ad_ids: selectedCompetitorAdIds,
          carousel_product_urls: carouselProductUrls,
          use_creative_engine: true,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Failed to generate ads');
        return;
      }
      if (data.ads) {
        setAds(data.ads.map(normalizeLoadedAd));
      }
      if (data.competitor_intel) setCompetitorIntel(data.competitor_intel);
      setFormatFilter('all');
      setGeneratingProgress({
        step: totalSteps,
        total: totalSteps,
        label: 'Creatives ready',
      });
      setToastMessage(
        data.note ||
          (selected_ads.length
            ? `Created ${data.count || 0} creatives from your selection`
            : `Created ${data.count || 0} Meta-style creatives from your product`)
      );
      setTimeout(() => setToastMessage(null), 4000);
    } finally {
      window.clearInterval(progressTimer);
      setGenerating(false);
    }
  }

  async function handlePreviewCarouselUrls() {
    if (!carouselProductUrls.trim()) return;
    setResolvingCarousel(true);
    setCarouselPreviewNote(null);
    try {
      const res = await fetch('/api/ads/carousel-products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_urls: carouselProductUrls }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCarouselPreviewNote(data.error || 'Could not read those product URLs');
        return;
      }
      setCarouselPreviewNote(
        `${data.ready_count} ready with images` +
          (data.failed_count ? ` · ${data.failed_count} skipped (no image)` : '') +
          (data.note ? ` — ${data.note}` : '')
      );
    } catch {
      setCarouselPreviewNote('Could not preview product URLs');
    } finally {
      setResolvingCarousel(false);
    }
  }

  async function handleManualAdd() {
    if (!campaignInputId) return;
    const res = await fetch('/api/ads/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaign_input_id: campaignInputId, ...manualForm }),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Failed to add ad');
      return;
    }
    setAds((prev) => [...prev, data]);
    setShowManualAdd(false);
    setManualForm({ headline: '', copy_text: '', image_url: '', ad_format: 'single_image' });
    setToastMessage('Manual ad added — edit & approve when ready');
    setTimeout(() => setToastMessage(null), 3000);
  }

  function cardsFromAd(ad: GeneratedAd) {
    const existing = ad.media_payload?.cards || [];
    if (existing.length) {
      return existing.map((card) => ({
        image_url: card.image_url || '',
        link: card.link || card.product_url || '',
        headline: card.headline || '',
      }));
    }
    return [
      {
        image_url: ad.image_url || '',
        link: '',
        headline: ad.headline || '',
      },
    ];
  }

  async function loadAllCarouselFromUrls() {
    if (!editForm) return;
    const lines = editForm.bulk_urls
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < CAROUSEL_URL_MIN) {
      alert(`Paste at least ${CAROUSEL_URL_MIN} product URLs, one per line.`);
      return;
    }
    setResolvingCarousel(true);
    try {
      const res = await fetch('/api/ads/carousel-products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_urls: editForm.bulk_urls }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Could not load product photos');
        return;
      }
      const cards = (data.products || [])
        .filter((product: { image_url?: string | null }) => product.image_url)
        .slice(0, CAROUSEL_URL_MAX)
        .map(
          (product: {
            image_url: string;
            product_url?: string;
            product_name?: string;
          }) => ({
            image_url: product.image_url,
            link: product.product_url || '',
            headline: (product.product_name || editForm.headline || '').slice(0, 40),
          })
        );
      if (!cards.length) {
        alert('None of those URLs returned a product photo.');
        return;
      }
      setEditForm({
        ...editForm,
        ad_format: 'carousel',
        cards,
        image_url: cards[0].image_url,
      });
      setToastMessage(`Loaded ${cards.length} carousel photos`);
      setTimeout(() => setToastMessage(null), 2500);
    } finally {
      setResolvingCarousel(false);
    }
  }

  async function handleFullSaveEdit() {
    if (!editForm) return;
    const carouselCards =
      editForm.ad_format === 'carousel'
        ? editForm.cards
            .filter((card) => card.image_url.trim())
            .slice(0, CAROUSEL_URL_MAX)
            .map((card) => ({
              image_url: card.image_url.trim(),
              headline: (card.headline || editForm.headline).slice(0, 40),
              link: card.link.trim() || undefined,
              product_url: card.link.trim() || undefined,
            }))
        : [];
    const cover = carouselCards[0]?.image_url || editForm.image_url;
    const res = await fetch(`/api/ads/${editForm.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        headline: editForm.headline.slice(0, 40),
        copy_text: editForm.copy_text.slice(0, 2200),
        image_url: cover,
        ad_format: editForm.ad_format,
        media_payload: {
          manual: true,
          aspect: editForm.ad_format === 'stories' ? '9:16' : '1:1',
          product_images: carouselCards.length
            ? carouselCards.map((card) => card.image_url)
            : cover
              ? [cover]
              : [],
          ...(editForm.ad_format === 'carousel'
            ? { cards: carouselCards, carousel_source: 'manual' }
            : {}),
        },
      }),
    });
    const updated = await res.json();
    if (!res.ok) {
      alert(updated.error || 'Failed to save');
      return;
    }
    setAds((prev) => prev.map((a) => (a.id === editForm.id ? { ...a, ...updated } : a)));
    setEditForm(null);
    setEditingId(null);
  }

  async function handleDeleteAd(id: string) {
    if (!confirm('Remove this creative?')) return;
    const res = await fetch(`/api/ads/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json();
      alert(data.error || 'Failed to delete');
      return;
    }
    setAds((prev) => prev.filter((a) => a.id !== id));
  }

  async function updateAd(id: string, status?: string, copy_text?: string) {
    const res = await fetch(`/api/ads/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, copy_text }),
    });

    const updated = await res.json();
    if (!res.ok) {
      alert(updated.error || 'Failed to update creative');
      return;
    }
    setAds((prev) => prev.map((a) => (a.id === id ? { ...a, ...updated } : a)));
    setEditingId(null);
  }

  async function bulkStatus(ids: string[], status: 'approved' | 'rejected' | 'pending') {
    if (!ids.length) return;
    const res = await fetch('/api/ads/bulk', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, status }),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Bulk update failed');
      return;
    }
    const updated = new Map(
      ((data.updated || []) as GeneratedAd[]).map((ad) => [ad.id, normalizeLoadedAd(ad)])
    );
    setAds((current) => current.map((ad) => updated.get(ad.id) || ad));
    if (data.skipped?.length) {
      setToastMessage(`${data.skipped.length} flagged creative(s) were not approved.`);
    }
  }

  async function regenerateAd(
    ad: GeneratedAd,
    mode: 'copy' | 'visual' | 'all' | 'duplicate',
    template?: string
  ) {
    if (!selectedProductId) return;
    setRegeneratingId(ad.id);
    try {
      const res = await fetch(`/api/ads/${ad.id}/regenerate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          product_id: selectedProductId,
          language,
          tone:
            template?.startsWith('diwali-') || /diwali/i.test(tone)
              ? 'Diwali festive'
              : tone,
          template: template || ad.media_payload?.template,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Regeneration failed');
        return;
      }
      const replacement = normalizeLoadedAd(data.ad || data);
      setAds((current) =>
        mode === 'duplicate'
          ? [...current, replacement]
          : current.map((item) => (item.id === ad.id ? replacement : item))
      );
    } finally {
      setRegeneratingId(null);
    }
  }

  async function fixAllFlagged() {
    const flagged = ads.filter((ad) => ad.media_payload?.quality_valid === false);
    for (const ad of flagged) {
      await regenerateAd(ad, 'all');
    }
  }

  const approved = ads.filter((a) => a.status === 'approved');
  const approvedCount = approved.length;

  useEffect(() => {
    if (approved.length === 0) {
      setAndromedaPreview(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void fetch('/api/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'andromeda_score',
          mode: 'launch',
          objective: 'OUTCOME_SALES',
          hasPixel: true,
          ads: approved.slice(0, 12).map((ad) => ({
            id: ad.id,
            headline: ad.headline,
            copy_text: ad.copy_text,
            ad_format: ad.ad_format,
          })),
        }),
      })
        .then((res) => res.json())
        .then((json) => {
          if (cancelled || !json?.report) return;
          setAndromedaPreview({
            score: json.report.score,
            grade: json.report.grade,
            ready: json.report.ready,
            canLaunch: json.report.canLaunch,
            summary: json.report.summary,
          });
        })
        .catch(() => {
          if (!cancelled) setAndromedaPreview(null);
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Fingerprint approved pack — avoid re-scoring on unrelated re-renders
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    approved
      .map((a) => `${a.id}:${a.headline}:${a.copy_text?.slice(0, 40)}:${a.ad_format}`)
      .join('|'),
  ]);

  const filtered = ads.filter((ad) => {
    if (formatFilter !== 'all' && normalizeFormat(ad) !== formatFilter) return false;
    if (statusFilter !== 'all' && ad.status !== statusFilter) return false;
    if (productFilter !== 'all' && ad.media_payload?.product_id !== productFilter) return false;
    if (qualityFilter === 'valid' && ad.media_payload?.quality_valid !== true) return false;
    if (qualityFilter === 'flagged' && ad.media_payload?.quality_valid !== false) return false;
    return true;
  });

  const counts = ads.reduce<Record<string, number>>((acc, ad) => {
    const f = normalizeFormat(ad);
    acc[f] = (acc[f] || 0) + 1;
    return acc;
  }, {});

  const approvedByFormat = approved.reduce<Record<string, number>>((acc, ad) => {
    const f = normalizeFormat(ad);
    acc[f] = (acc[f] || 0) + 1;
    return acc;
  }, {});

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!campaignInputId) {
    return (
      <div className="text-center py-20">
        <Sparkles className="w-12 h-12 text-muted mx-auto mb-4" />
        <h2 className="text-xl font-semibold mb-2">Complete onboarding first</h2>
        <p className="text-muted mb-4">Add your website & competitors, then generate Meta-ready creatives.</p>
        <a href="/onboarding" className="btn-primary">
          Go to Onboarding
        </a>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold">Ad Generation & Competitor Benchmark</h1>
          <p className="text-muted mt-1">
            Select competitor Meta Ads to outcompete, generate custom counter-creatives, then launch
          </p>
        </div>
      </div>

      {/* Step Navigation Bar */}
      <div className="bg-white border border-purple-200 p-3 rounded-2xl mb-6 flex flex-col lg:flex-row items-center justify-between gap-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <button
            type="button"
            className={`flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeStep === 'step1_select_competitor'
                ? 'bg-purple-600 text-white shadow-md'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
            onClick={() => setActiveStep('step1_select_competitor')}
          >
            <span className="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-[10px] shrink-0">1</span>
            Step 1: Pick best ads ({selectedCompetitorAdIds.length})
          </button>

          <button
            type="button"
            className={`flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeStep === 'step2_our_counter_ads'
                ? 'bg-purple-600 text-white shadow-md'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
            onClick={() => setActiveStep('step2_our_counter_ads')}
          >
            <span className="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-[10px] shrink-0">2</span>
            Step 2: Replicate &amp; edit ({ads.length})
          </button>

          {approvedCount > 0 && (
            <button
              type="button"
              className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 bg-[var(--meta-blue)] text-white shadow-md"
              onClick={() => goToCampaignLaunch(selectedLibraryAds)}
            >
              <Rocket className="w-4 h-4" /> Launch on Meta →
            </button>
          )}
        </div>

        {andromedaPreview && approvedCount > 0 && (
          <div
            className={`mt-3 w-full rounded-xl border px-3 py-2 text-xs flex flex-wrap items-center gap-2 ${
              andromedaPreview.ready
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : andromedaPreview.canLaunch
                  ? 'border-amber-200 bg-amber-50 text-amber-950'
                  : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="font-semibold">
              Andromeda {andromedaPreview.score}/100 · {andromedaPreview.grade}
            </span>
            <span className="opacity-80">{andromedaPreview.summary}</span>
            <a href="/optimize" className="ml-auto font-semibold underline underline-offset-2">
              Optimize →
            </a>
          </div>
        )}

        <button
          className="w-full lg:w-auto btn-primary flex items-center justify-center gap-2 text-xs py-2.5 px-5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 font-bold text-white shadow-md"
          onClick={handleGenerate}
          disabled={generating}
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {ads.length > 0 ? 'Regenerate from selection' : 'Generate & Replicate'}
        </button>
      </div>

      {loadError && (
        <div className="mb-6 meta-card p-4 border-amber-200 bg-amber-50 text-amber-900 text-sm">
          {loadError}{' '}
          <a href="/onboarding" className="font-semibold text-[var(--meta-blue)] hover:underline">
            Go to Onboarding →
          </a>
        </div>
      )}

      {loading && (
        <div className="meta-card p-12 flex flex-col items-center justify-center text-center">
          <Loader2 className="w-8 h-8 animate-spin text-[var(--meta-blue)] mb-3" />
          <p className="text-sm text-[var(--muted)]">Loading competitor ads from Meta Ad Library…</p>
        </div>
      )}

      {!loading && activeStep === 'step1_select_competitor' && competitorIntel.length === 0 && (
        <div className="meta-card p-10 text-center">
          <Swords className="w-12 h-12 text-[var(--muted)] mx-auto mb-4" />
          <h2 className="text-lg font-bold mb-2">No competitors configured yet</h2>
          <p className="text-sm text-[var(--muted)] mb-6 max-w-md mx-auto">
            Add your website and at least one competitor URL in onboarding. We&apos;ll fetch their live Meta ads for you to clone.
          </p>
          <a href="/onboarding" className="btn-primary inline-flex items-center gap-2">
            Complete onboarding →
          </a>
        </div>
      )}

      {activeStep === 'step1_select_competitor' && competitorIntel.length > 0 && (
        <div className="mb-6 border border-purple-200 bg-gradient-to-r from-purple-50/90 via-indigo-50/70 to-blue-50/90 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-purple-600 text-white shadow-md">
                <Swords className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-bold text-base text-gray-900 flex items-center gap-2">
                  Competitor Intelligence
                  <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-800 uppercase tracking-wider border border-slate-300">
                    Website intel · Meta Library link
                  </span>
                </h2>
                <p className="text-xs text-muted">
                  We scrape the competitor website for positioning. Live Meta creatives/spend are not available without the official Ad Library API.
                </p>
              </div>
            </div>

            <div className="flex bg-white/80 border border-purple-100 p-1 rounded-xl shrink-0 text-xs">
              <button
                type="button"
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors flex items-center gap-1.5 ${
                  compTab === 'strategy' ? 'bg-purple-600 text-white shadow-sm' : 'text-gray-700 hover:bg-gray-100'
                }`}
                onClick={() => setCompTab('strategy')}
              >
                <ShieldCheck className="w-3.5 h-3.5" /> Counter Strategy
              </button>
              <button
                type="button"
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors flex items-center gap-1.5 ${
                  compTab === 'meta_ads' ? 'bg-purple-600 text-white shadow-sm' : 'text-gray-700 hover:bg-gray-100'
                }`}
                onClick={() => setCompTab('meta_ads')}
              >
                <Radio className="w-3.5 h-3.5" /> Meta Ad Library
              </button>
            </div>
          </div>

          <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-xs text-amber-950 flex items-start gap-2">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="leading-snug">
              <strong>How to pick winners:</strong> Ads are sorted like Meta Ad Library (total impressions).
              Badges use Library rank + how long the ad has been running. Meta does <strong>not</strong> publish
              commercial spend/ROAS for these ads — choose creatives that match your product, then we replicate
              them with your store assets in Step 2.
            </p>
          </div>

          {compTab === 'strategy' ? (
            <div className="grid md:grid-cols-3 gap-4">
              {competitorIntel.map((comp, idx) => (
                <div key={idx} className="bg-white/95 backdrop-blur rounded-xl p-4 border border-purple-100 shadow-sm flex flex-col justify-between space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-bold text-gray-900 truncate">{comp.brand}</span>
                      <a
                        href={comp.meta_ad_library_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] text-indigo-600 hover:underline inline-flex items-center gap-1 shrink-0 font-semibold bg-indigo-50 px-2 py-0.5 rounded"
                      >
                        Meta Ad Library <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    
                    <p className="text-[11px] font-semibold text-purple-700 bg-purple-50 px-2 py-1 rounded-md mb-2">
                      {comp.positioning}
                    </p>

                    <div className="text-xs text-gray-600 space-y-1">
                      <p className="line-clamp-2 italic text-[11px]">&quot;{comp.hook}&quot;</p>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-gray-100 bg-emerald-50/80 -mx-4 -mb-4 p-3 rounded-b-xl">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1 mb-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Our Counter-Strategy
                    </p>
                    <p className="text-xs text-emerald-950 font-medium leading-snug">
                      {comp.counterAngle}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600">
                  {loadingLiveMeta ? (
                    <span className="inline-flex items-center gap-2 font-medium text-indigo-700">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Fetching live ads from Meta Ad Library…
                    </span>
                  ) : liveMetaError ? (
                    <span className="text-red-700">{liveMetaError}</span>
                  ) : (
                    <span>
                      {(() => {
                        const ads = competitorIntel.flatMap((c) => c.live_meta_ads || []);
                        const liveCount = ads.filter((a) => a.source !== 'manual').length;
                        const sampleCount = ads.filter((a) => a.source === 'manual').length;
                        if (liveCount > 0) {
                          return `${liveCount} live Library ads loaded`;
                        }
                        if (sampleCount > 0) {
                          return `${sampleCount} sample ads shown (live Library unavailable on this server)`;
                        }
                        return 'No Library ads loaded yet';
                      })()}
                      {competitorIntel[0]?.library_fetch_note
                        ? ` · ${competitorIntel[0].library_fetch_note}`
                        : ''}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 inline-flex items-center gap-1.5 disabled:opacity-60"
                  onClick={() => fetchLiveMetaAds(true)}
                  disabled={loadingLiveMeta || !campaignInputId}
                >
                  {loadingLiveMeta ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radio className="w-3.5 h-3.5" />}
                  Refresh from Ad Library
                </button>
              </div>

              {competitorIntel.map((comp, idx) => {
                const adsList = [...(comp.live_meta_ads || [])].sort(
                  (a, b) => (b.performance_score || 0) - (a.performance_score || 0)
                );
                return (
                  <div key={idx} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-purple-600 to-indigo-600 text-white font-bold text-sm flex items-center justify-center shrink-0">
                          {comp.brand.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-sm text-gray-900 truncate">{comp.brand}</h3>
                          <p className="text-[11px] text-muted truncate">
                            {comp.domain}
                            {comp.meta_page_id ? ` · Page ${comp.meta_page_id}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                          {adsList.length} library ads
                        </span>
                        <a
                          href={comp.meta_ad_library_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10px] text-indigo-600 hover:underline inline-flex items-center gap-1 font-semibold"
                        >
                          Open in Library <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>

                    {adsList.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-indigo-200 bg-white/80 p-4 text-sm text-slate-700">
                        <p className="font-semibold text-slate-900 mb-1">No Ad Library creatives loaded yet</p>
                        <p className="text-xs text-muted leading-relaxed mb-3">
                          {comp.library_fetch_note ||
                            'We look for active and paused Meta ads (top performers by impressions). Refresh, or generate Meta-style creatives from your approved product.'}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <a
                            href={comp.meta_ad_library_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs btn-secondary py-2 px-3 inline-flex items-center gap-1.5 text-indigo-700 bg-indigo-50 border-indigo-200 font-semibold"
                          >
                            <Eye className="w-3.5 h-3.5" /> Open Meta Ad Library
                          </a>
                          <button
                            type="button"
                            className="text-xs font-bold py-2 px-3 rounded-lg border bg-purple-50 text-purple-900 border-purple-200"
                            onClick={() => void fetchLiveMetaAds(true)}
                            disabled={loadingLiveMeta}
                          >
                            {loadingLiveMeta ? 'Refreshing…' : 'Refresh Library ads'}
                          </button>
                          <button
                            type="button"
                            className="text-xs font-bold py-2 px-3 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 text-white"
                            onClick={handleGenerate}
                            disabled={generating || !selectedProductId}
                          >
                            Generate from my product →
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {adsList.map((ad) => {
                          const selected = selectedCompetitorAdIds.includes(ad.id);
                          return (
                            <div
                              key={ad.id}
                              className={`bg-white rounded-2xl border shadow-sm overflow-hidden flex flex-col ${
                                selected ? 'border-emerald-400 ring-2 ring-emerald-200' : 'border-purple-100'
                              }`}
                            >
                              <div className="relative aspect-[4/5] bg-gray-100">
                                {ad.media_url ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={competitorMediaSrc(ad.media_url)}
                                    alt={ad.headline || comp.brand}
                                    className="w-full h-full object-cover"
                                    onError={(e) => {
                                      e.currentTarget.style.display = 'none';
                                    }}
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-xs text-muted p-4 text-center">
                                    Creative preview unavailable — open Library snapshot
                                  </div>
                                )}
                                <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                                  {ad.source === 'manual' && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-white shadow">
                                      SAMPLE · not live Library
                                    </span>
                                  )}
                                  {ad.source !== 'manual' &&
                                    /previous Ad Library ads saved/i.test(
                                      comp.library_fetch_note || ''
                                    ) && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white shadow">
                                        PREVIOUS · saved Library
                                      </span>
                                    )}
                                  {ad.performance_label && (
                                    <span
                                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${performanceBadgeClass(
                                        ad.performance_rating
                                      )}`}
                                    >
                                      {ad.performance_rating === 'WINNER' ? '★ ' : ''}
                                      {ad.performance_label}
                                      {ad.library_rank ? ` · #${ad.library_rank}` : ''}
                                    </span>
                                  )}
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                                    {ad.active_status}
                                  </span>
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/70 text-white uppercase">
                                    {ad.ad_format.replace('_', ' ')}
                                  </span>
                                </div>
                              </div>
                              <div className="p-3 space-y-2 flex-1 flex flex-col">
                                <p className="text-[10px] text-muted font-mono">Library ID {ad.library_id}</p>
                                {ad.headline && (
                                  <p className="text-sm font-bold text-gray-900 line-clamp-2">{ad.headline}</p>
                                )}
                                {ad.performance_reason && (
                                  <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1.5 leading-snug">
                                    <Flame className="w-3 h-3 inline mr-1 text-amber-600" />
                                    {ad.performance_reason}
                                    {ad.runtime_days != null ? ` · ${ad.runtime_days}d live` : ''}
                                    {ad.performance_score != null ? ` · score ${ad.performance_score}` : ''}
                                  </p>
                                )}
                                <p className="text-xs text-gray-700 line-clamp-4 flex-1">
                                  {ad.primary_text || 'No primary text captured'}
                                </p>
                                <div className="flex flex-wrap gap-1">
                                  {(ad.publisher_platforms || []).slice(0, 4).map((p) => (
                                    <span
                                      key={p}
                                      className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200"
                                    >
                                      {p}
                                    </span>
                                  ))}
                                  {ad.started_date && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-50 text-slate-600">
                                      Started {ad.started_date}
                                    </span>
                                  )}
                                </div>
                                <div className="flex gap-2 pt-1">
                                  {(ad.snapshot_url || comp.meta_ad_library_url) && (
                                    <a
                                      href={ad.snapshot_url || comp.meta_ad_library_url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="flex-1 text-[11px] font-semibold py-2 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 text-center"
                                    >
                                      View in Library
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    className={`flex-1 text-[11px] font-bold py-2 rounded-lg border ${
                                      selected
                                        ? 'bg-emerald-600 text-white border-emerald-700'
                                        : 'bg-purple-50 text-purple-900 border-purple-200'
                                    }`}
                                    onClick={() => toggleCompetitorAdSelection(ad)}
                                  >
                                    {selected ? 'Selected' : 'Select to replicate'}
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Floating Action Bar for Step 1 */}
      {activeStep === 'step1_select_competitor' && selectedProductId && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-purple-950/95 backdrop-blur text-white border border-purple-500/40 px-6 py-3.5 rounded-2xl shadow-2xl flex items-center gap-4 animate-in slide-in-from-bottom-5 duration-200">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-emerald-500 text-white text-xs font-bold flex items-center justify-center shadow">
              {selectedLibraryAds.length || selectedCompetitorAdIds.length || '•'}
            </span>
            <p className="text-xs font-semibold max-w-[220px]">
              {selectedLibraryAds.length || selectedCompetitorAdIds.length
                ? 'Selected — we will replicate these with your product'
                : 'No Library ads selected — generate Meta-style creatives from your product'}
            </p>
          </div>

          {products.length > 0 ? (
            <select
              className="text-xs rounded-lg border border-purple-300 bg-white text-slate-900 px-2.5 py-2 max-w-[220px]"
              value={selectedProductId}
              onChange={(event) => setSelectedProductId(event.target.value)}
              aria-label="Product to advertise"
            >
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.brand_name} · {product.product_name}
                </option>
              ))}
            </select>
          ) : (
            <a href="/onboarding?step=2" className="text-xs underline font-semibold">
              Add an approved product
            </a>
          )}

          <button
            type="button"
            className="btn-primary text-xs py-2.5 px-5 bg-gradient-to-r from-purple-500 to-indigo-500 hover:from-purple-600 hover:to-indigo-600 font-bold text-white shadow-lg flex items-center gap-1.5"
            onClick={handleGenerate}
            disabled={generating || !selectedProductId}
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            Generate creative pack →
          </button>
        </div>
      )}

      {/* Step 2 Content: Rendered strictly when activeStep === 'step2_our_counter_ads' */}
      {activeStep === 'step2_our_counter_ads' && (
        <Step2Studio
          products={products}
          selectedProductId={selectedProductId}
          language={language}
          tone={tone}
          variantCount={variantCount}
          formats={desiredFormats}
          carouselProductUrls={carouselProductUrls}
          carouselHook={carouselHook}
          carouselOverlays={carouselOverlays}
          carouselReels={carouselReels}
          reelsAudio={reelsAudio}
          generating={generating}
          resolvingCarousel={resolvingCarousel}
          carouselPreviewNote={carouselPreviewNote}
          onProductChange={setSelectedProductId}
          onLanguageChange={setLanguage}
          onToneChange={setTone}
          onVariantCountChange={setVariantCount}
          onFormatsChange={setDesiredFormats}
          onCarouselProductUrlsChange={setCarouselProductUrls}
          onCarouselHookChange={setCarouselHook}
          onCarouselOverlaysChange={setCarouselOverlays}
          onCarouselReelsChange={setCarouselReels}
          onReelsAudioChange={setReelsAudio}
          onPreviewCarouselUrls={handlePreviewCarouselUrls}
          onGenerate={handleGenerate}
        >

          {selectedLibraryAds.length > 0 && (
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-indigo-950">
                  Selected competitor ads ({selectedLibraryAds.length}) — replicated below with your products
                </h3>
                <button
                  type="button"
                  className="text-xs font-semibold text-indigo-700 hover:underline"
                  onClick={() => setActiveStep('step1_select_competitor')}
                >
                  Change selection
                </button>
              </div>
              <div className="flex gap-3 overflow-x-auto pb-1">
                {selectedLibraryAds.map((ad) => (
                  <div
                    key={ad.id}
                    className="min-w-[160px] max-w-[180px] bg-white rounded-xl border border-indigo-100 overflow-hidden shrink-0"
                  >
                    {ad.media_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={competitorMediaSrc(ad.media_url)}
                        alt=""
                        className="h-24 w-full object-cover"
                      />
                    )}
                    <div className="p-2 space-y-1">
                      {ad.performance_label && (
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${performanceBadgeClass(
                            ad.performance_rating
                          )}`}
                        >
                          {ad.performance_label}
                        </span>
                      )}
                      <p className="text-[11px] font-semibold line-clamp-2">{ad.headline || ad.library_id}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            {ads.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {FORMAT_FILTERS.map(({ id, label, icon: Icon }) => {
                  const count = id === 'all' ? ads.length : counts[id] || 0;
                  const active = formatFilter === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setFormatFilter(id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm border transition-colors ${
                        active
                          ? 'bg-primary text-white border-primary'
                          : 'bg-white text-foreground border-[var(--border)] hover:bg-gray-50'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                      <span className={`text-xs ${active ? 'text-white/80' : 'text-muted'}`}>({count})</span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <select className="input !w-auto min-w-[130px] text-xs py-1.5" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}>
                <option value="all">All statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
              <select className="input !w-auto min-w-[150px] text-xs py-1.5" value={productFilter} onChange={(event) => setProductFilter(event.target.value)}>
                <option value="all">All products</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.product_name}
                  </option>
                ))}
              </select>
              <select className="input !w-auto min-w-[130px] text-xs py-1.5" value={qualityFilter} onChange={(event) => setQualityFilter(event.target.value as typeof qualityFilter)}>
                <option value="all">All quality</option>
                <option value="valid">Valid only</option>
                <option value="flagged">Flagged only</option>
              </select>
              <button type="button" className="btn-secondary text-xs py-2" onClick={() => bulkStatus(ads.filter((ad) => ad.media_payload?.quality_valid !== false).map((ad) => ad.id), 'approved')}>
                Approve all valid
              </button>
              <button
                type="button"
                className="btn-secondary text-xs py-2"
                onClick={fixAllFlagged}
                disabled={!ads.some((ad) => ad.media_payload?.quality_valid === false)}
              >
                Fix all flagged
              </button>
              <button type="button" className="btn-secondary text-xs py-2" onClick={() => bulkStatus(filtered.map((ad) => ad.id), 'rejected')}>
                Reject filtered
              </button>
              <button
                type="button"
                className="text-xs font-bold px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 inline-flex items-center gap-1.5"
                onClick={() => setShowManualAdd((v) => !v)}
              >
                <Plus className="w-3.5 h-3.5" /> Add my ad manually
              </button>
            </div>
          </div>

          {showManualAdd && (
            <div className="card p-4 space-y-3 border-emerald-200">
              <h4 className="text-sm font-bold">Manual creative</h4>
              <p className="text-xs text-muted">
                Upload image/video or paste a URL. Headline ≤40 · primary text ≤125 ideal (Meta).
              </p>
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  className="input text-sm"
                  placeholder="Headline (max 40)"
                  value={manualForm.headline}
                  onChange={(e) => setManualForm((f) => ({ ...f, headline: e.target.value }))}
                />
                <select
                  className="input text-sm"
                  value={manualForm.ad_format}
                  onChange={(e) =>
                    setManualForm((f) => ({ ...f, ad_format: e.target.value as MetaAdFormat }))
                  }
                >
                  <option value="single_image">Single image</option>
                  <option value="carousel">Carousel</option>
                  <option value="stories">Stories</option>
                  <option value="video">Video</option>
                </select>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                <label className="btn-secondary text-xs py-2 px-3 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0">
                  {uploadingMedia ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  Upload image / video
                  <input
                    type="file"
                    accept="image/*,video/mp4,video/webm,video/quicktime"
                    className="hidden"
                    disabled={uploadingMedia}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const uploaded = await uploadMediaFile(file);
                      if (!uploaded) return;
                      setManualForm((f) => ({
                        ...f,
                        image_url: uploaded.url,
                        ad_format: uploaded.is_video ? 'video' : f.ad_format,
                      }));
                    }}
                  />
                </label>
                <input
                  className="input text-sm flex-1"
                  placeholder="Or paste image / video URL (https://…)"
                  value={manualForm.image_url}
                  onChange={(e) => setManualForm((f) => ({ ...f, image_url: e.target.value }))}
                />
              </div>
              {manualForm.image_url && (
                <div className="rounded-lg border border-gray-200 overflow-hidden bg-gray-50 max-h-40 flex items-center justify-center">
                  {/\.(mp4|webm|mov)(\?|$)/i.test(manualForm.image_url) ||
                  manualForm.ad_format === 'video' ? (
                    <video src={manualForm.image_url} className="max-h-40" controls muted />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={manualForm.image_url} alt="Preview" className="max-h-40 object-contain" />
                  )}
                </div>
              )}
              <textarea
                className="input text-sm min-h-[90px]"
                placeholder="Primary text (your brand only — no competitor names)"
                value={manualForm.copy_text}
                onChange={(e) => setManualForm((f) => ({ ...f, copy_text: e.target.value }))}
              />
              <div className="flex gap-2">
                <button type="button" className="btn-primary text-xs py-2" onClick={handleManualAdd}>
                  Save manual ad
                </button>
                <button type="button" className="btn-secondary text-xs py-2" onClick={() => setShowManualAdd(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {ads.length === 0 && !generating && (
            <div className="card text-center py-12">
              <Sparkles className="w-10 h-10 text-primary mx-auto mb-3" />
              <p className="font-medium">No creatives yet</p>
              <p className="text-muted text-sm mt-1 max-w-md mx-auto">
                Pick competitor Library ads when available, or generate Meta-style creatives directly from your approved product.
              </p>
              <button
                type="button"
                className="btn-primary mt-4 inline-flex items-center gap-2 text-xs py-2 px-4"
                onClick={handleGenerate}
                disabled={!selectedProductId || generating}
              >
                <Sparkles className="w-4 h-4" /> Generate creative pack
              </button>
            </div>
          )}

          {generating && (
            <div className="card text-center py-12 relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-purple-50 via-white to-indigo-50 animate-pulse" />
              <div className="relative">
                <Loader2 className="w-12 h-12 text-purple-600 animate-spin mx-auto mb-4" />
                <p className="font-semibold text-lg text-slate-900">Generating your Meta ads…</p>
                <p className="text-sm text-muted mt-2">{generatingProgress.label || 'Working on creatives'}</p>
                <div className="mt-5 max-w-sm mx-auto">
                  <div className="flex justify-between text-xs font-semibold text-purple-800 mb-1.5">
                    <span>
                      Step {Math.min(generatingProgress.step, generatingProgress.total)} of{' '}
                      {generatingProgress.total}
                    </span>
                    <span>
                      {Math.round(
                        (Math.min(generatingProgress.step, generatingProgress.total) /
                          Math.max(generatingProgress.total, 1)) *
                          100
                      )}
                      %
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-purple-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-purple-500 to-indigo-500 transition-all duration-700 ease-out"
                      style={{
                        width: `${Math.round(
                          (Math.min(generatingProgress.step, generatingProgress.total) /
                            Math.max(generatingProgress.total, 1)) *
                            100
                        )}%`,
                      }}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted mt-4">
                  Please wait — images and copy are being composed for your packshot.
                </p>
              </div>
            </div>
          )}

          <div id="ads-grid" className="grid sm:grid-cols-2 xl:grid-cols-3 gap-5">
        {filtered.map((ad) => {
          const format = normalizeFormat(ad);
          const meta = META_AD_FORMATS[format];
          const headline = ad.headline || null;
          const angle = ad.angle;
          const isReplicate = !!ad.media_payload?.replicate || !!ad.media_payload?.source_library_id;
          const isManual = !!ad.media_payload?.manual || angle === 'manual';

          return (
            <div
              key={ad.id}
              className={`card p-0 overflow-hidden ${
                ad.status === 'approved'
                  ? 'ring-2 ring-green-500'
                  : ad.status === 'rejected'
                    ? 'opacity-60'
                    : ''
              }`}
            >
              <div className="bg-[#f0f2f5] px-3 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#65676b] uppercase tracking-wide truncate">
                  {meta.placement}
                </span>
                <span className="text-[11px] text-[#65676b] shrink-0">
                  {meta.shortLabel} · {meta.aspect}
                </span>
              </div>

              {ad.image_url && <AdMedia ad={ad} />}

              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span className="text-xs font-medium text-muted shrink-0">#{ad.variant_number}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 truncate">
                      {meta.label}
                    </span>
                    {isReplicate && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-50 text-purple-800">
                        Replicated
                      </span>
                    )}
                    {isManual && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800">
                        Manual
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${
                      ad.status === 'approved'
                        ? 'bg-green-100 text-green-700'
                        : ad.status === 'rejected'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-gray-100 text-muted'
                    }`}
                  >
                    {ad.status}
                  </span>
                </div>

                {ad.media_payload?.source_headline && (
                  <p className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2 py-1.5">
                    Inspired by: <span className="font-medium">{ad.media_payload.source_headline}</span>
                  </p>
                )}

                {ad.media_payload?.product_name && (
                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 p-2">
                    {ad.media_payload.primary_packshot && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={ad.media_payload.primary_packshot}
                        alt=""
                        className="w-9 h-9 object-contain rounded bg-white"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] uppercase tracking-wide text-muted">Product used</p>
                      <p className="text-xs font-semibold truncate">{ad.media_payload.product_name}</p>
                    </div>
                    {typeof ad.media_payload.quality_score === 'number' && (
                      <span
                        className={`text-[10px] font-bold px-2 py-1 rounded-full ${
                          ad.media_payload.quality_valid
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {ad.media_payload.quality_score}/100
                      </span>
                    )}
                  </div>
                )}

                {ad.media_payload?.quality_flags?.length ? (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-950">
                    <p className="font-bold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> Needs attention
                    </p>
                    <p>{ad.media_payload.quality_flags.join(' · ')}</p>
                  </div>
                ) : null}

                {ad.media_payload?.meta_scorecard?.length ? (
                  <div className="rounded-lg border border-slate-200 px-2.5 py-2">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                      Meta creative scorecard
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {ad.media_payload.meta_scorecard.map((check) => (
                        <span
                          key={check.key}
                          title={check.note}
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            check.pass
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-rose-50 text-rose-800'
                          }`}
                        >
                          {check.pass ? '✓' : '✗'} {check.label}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {editForm?.id === ad.id ? (
                  <div className="space-y-2 border border-purple-100 rounded-xl p-3 bg-purple-50/40">
                    <p className="text-[10px] font-bold uppercase text-purple-900">Full edit</p>
                    <input
                      className="input text-sm"
                      value={editForm.headline}
                      onChange={(e) => setEditForm({ ...editForm, headline: e.target.value })}
                      placeholder="Headline ≤40"
                    />
                    <textarea
                      className="input text-sm min-h-[90px]"
                      value={editForm.copy_text}
                      onChange={(e) => setEditForm({ ...editForm, copy_text: e.target.value })}
                      placeholder="Primary text (your brand only)"
                    />
                    <div className="flex flex-col gap-2">
                      <label className="btn-secondary text-xs py-2 px-3 inline-flex items-center justify-center gap-1.5 cursor-pointer">
                        {uploadingMedia ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ImageIcon className="w-3.5 h-3.5" />
                        )}
                        Change media (image / video)
                        <input
                          type="file"
                          accept="image/*,video/mp4,video/webm,video/quicktime"
                          className="hidden"
                          disabled={uploadingMedia}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file || !editForm) return;
                            const uploaded = await uploadMediaFile(file);
                            if (!uploaded) return;
                            setEditForm({
                              ...editForm,
                              image_url: uploaded.url,
                              ad_format: uploaded.is_video ? 'video' : editForm.ad_format,
                            });
                          }}
                        />
                      </label>
                      <input
                        className="input text-sm"
                        value={editForm.image_url}
                        onChange={(e) => setEditForm({ ...editForm, image_url: e.target.value })}
                        placeholder="Or paste media URL"
                      />
                      {editForm.ad_format !== 'carousel' && editForm.image_url && (
                        <div className="rounded-lg border bg-white max-h-32 overflow-hidden flex items-center justify-center">
                          {/\.(mp4|webm|mov)(\?|$)/i.test(editForm.image_url) ||
                          editForm.ad_format === 'video' ? (
                            <video src={editForm.image_url} className="max-h-32" controls muted />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={editForm.image_url}
                              alt="Media"
                              className="max-h-32 object-contain"
                            />
                          )}
                        </div>
                      )}
                      {editForm.ad_format === 'carousel' && (
                        <div className="space-y-2 rounded-lg border border-indigo-100 bg-white p-2">
                          <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-900">
                            All carousel photos &amp; URLs
                          </p>
                          <textarea
                            className="input text-xs min-h-[72px] font-mono"
                            placeholder={`Paste every product URL, one per line\nhttps://divyaprabhafoods.com/products/…`}
                            value={editForm.bulk_urls}
                            onChange={(e) =>
                              setEditForm({ ...editForm, bulk_urls: e.target.value })
                            }
                          />
                          <button
                            type="button"
                            className="btn-secondary text-[11px] py-1.5 w-full"
                            disabled={resolvingCarousel}
                            onClick={loadAllCarouselFromUrls}
                          >
                            {resolvingCarousel
                              ? 'Loading photos…'
                              : 'Add all photos from these URLs'}
                          </button>
                          {editForm.cards.map((card, index) => (
                            <div key={index} className="rounded-lg border border-slate-200 p-2 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[10px] font-semibold text-slate-600">
                                  Card {index + 1}
                                </p>
                                <button
                                  type="button"
                                  className="text-[10px] text-red-600"
                                  onClick={() =>
                                    setEditForm({
                                      ...editForm,
                                      cards: editForm.cards.filter((_, i) => i !== index),
                                    })
                                  }
                                >
                                  Remove
                                </button>
                              </div>
                              <input
                                className="input text-xs"
                                value={card.headline}
                                placeholder="Card headline"
                                onChange={(e) => {
                                  const cards = editForm.cards.slice();
                                  cards[index] = { ...card, headline: e.target.value };
                                  setEditForm({ ...editForm, cards });
                                }}
                              />
                              <input
                                className="input text-xs"
                                value={card.link}
                                placeholder="Product / destination URL"
                                onChange={(e) => {
                                  const cards = editForm.cards.slice();
                                  cards[index] = { ...card, link: e.target.value };
                                  setEditForm({ ...editForm, cards });
                                }}
                              />
                              <input
                                className="input text-xs"
                                value={card.image_url}
                                placeholder="Photo URL"
                                onChange={(e) => {
                                  const cards = editForm.cards.slice();
                                  cards[index] = { ...card, image_url: e.target.value };
                                  setEditForm({
                                    ...editForm,
                                    cards,
                                    image_url: index === 0 ? e.target.value : editForm.image_url,
                                  });
                                }}
                              />
                              <label className="text-[10px] text-indigo-800 cursor-pointer">
                                Upload photo
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  disabled={uploadingMedia}
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    const uploaded = await uploadMediaFile(file);
                                    if (!uploaded) return;
                                    setEditForm((current) => {
                                      if (!current) return current;
                                      const cards = current.cards.slice();
                                      cards[index] = {
                                        ...cards[index],
                                        image_url: uploaded.url,
                                      };
                                      return {
                                        ...current,
                                        cards,
                                        image_url: index === 0 ? uploaded.url : current.image_url,
                                      };
                                    });
                                  }}
                                />
                              </label>
                              {card.image_url && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={card.image_url}
                                  alt=""
                                  className="h-16 w-16 object-contain rounded border bg-slate-50"
                                />
                              )}
                            </div>
                          ))}
                          {editForm.cards.length < CAROUSEL_URL_MAX && (
                            <button
                              type="button"
                              className="text-[11px] text-indigo-800 font-semibold"
                              onClick={() =>
                                setEditForm({
                                  ...editForm,
                                  cards: [
                                    ...editForm.cards,
                                    { image_url: '', link: '', headline: '' },
                                  ],
                                })
                              }
                            >
                              + Add another photo &amp; URL
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <select
                      className="input text-sm"
                      value={editForm.ad_format}
                      onChange={(e) =>
                        setEditForm({ ...editForm, ad_format: e.target.value as MetaAdFormat })
                      }
                    >
                      <option value="single_image">Single image</option>
                      <option value="carousel">Carousel</option>
                      <option value="stories">Stories</option>
                      <option value="video">Video</option>
                    </select>
                    <div className="flex gap-2">
                      <button className="btn-primary text-xs py-1.5" onClick={handleFullSaveEdit}>
                        Save all
                      </button>
                      <button
                        className="btn-secondary text-xs py-1.5"
                        onClick={() => {
                          setEditForm(null);
                          setEditingId(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {headline && (
                      <div>
                        <p className="text-[10px] uppercase tracking-wide text-muted mb-0.5">
                          Headline ({(headline || '').length}/40)
                        </p>
                        <p className="text-sm font-semibold">{headline}</p>
                      </div>
                    )}
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-muted mb-0.5">
                        Primary text ({ad.copy_text.length} chars)
                      </p>
                      <p className="text-sm leading-relaxed">{ad.copy_text}</p>
                    </div>
                    {ad.media_payload?.destination_url && (
                      <p className="text-[11px] text-indigo-800 break-all">
                        Shop URL · {ad.media_payload.destination_url}
                      </p>
                    )}
                  </>
                )}

                {editForm?.id !== ad.id && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <select
                      className="input text-xs py-1.5 w-full"
                      value={ad.media_payload?.template || 'hero-product'}
                      onChange={(event) => regenerateAd(ad, 'visual', event.target.value)}
                      disabled={regeneratingId === ad.id}
                      aria-label="Creative template"
                    >
                      <option value="hero-product">Hero packshot</option>
                      <option value="offer-card">Offer card</option>
                      <option value="benefit-proof">Benefit proof</option>
                      <option value="recipe-lifestyle">Recipe / lifestyle</option>
                      <option value="variety-grid">Variety grid</option>
                      <optgroup label="Diwali scenes (brand intact)">
                        <option value="diwali-thali-incomplete">Diwali · Thali incomplete</option>
                        <option value="diwali-flavours-of-home">Diwali · Flavours of home</option>
                        <option value="diwali-taste-of-tradition">Diwali · Taste of tradition</option>
                        <option value="diwali-ghar-ka-swaad-stories">Diwali · Ghar ka swaad (9:16)</option>
                      </optgroup>
                    </select>
                    <button
                      className="flex items-center justify-center gap-1 text-xs py-2 px-2 rounded-lg bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                      onClick={() => regenerateAd(ad, 'copy')}
                      disabled={regeneratingId === ad.id}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Copy
                    </button>
                    <button
                      className="flex items-center justify-center gap-1 text-xs py-2 px-2 rounded-lg bg-purple-50 text-purple-800 hover:bg-purple-100"
                      onClick={() => regenerateAd(ad, 'visual')}
                      disabled={regeneratingId === ad.id}
                    >
                      <ImageIcon className="w-3.5 h-3.5" /> Visual
                    </button>
                    <button
                      className="flex items-center justify-center gap-1 text-xs py-2 px-2 rounded-lg bg-slate-50 text-slate-700 hover:bg-slate-100"
                      onClick={() => regenerateAd(ad, 'duplicate')}
                      disabled={regeneratingId === ad.id}
                    >
                      <Copy className="w-3.5 h-3.5" /> Duplicate
                    </button>
                    {ad.status !== 'approved' && (
                      <button
                        className="flex-1 flex items-center justify-center gap-1 text-xs py-2 rounded-lg bg-green-50 text-green-700 hover:bg-green-100"
                        onClick={() => updateAd(ad.id, 'approved')}
                        disabled={ad.media_payload?.quality_valid === false}
                        title={
                          ad.media_payload?.quality_valid === false
                            ? 'Fix flagged issues before approval'
                            : undefined
                        }
                      >
                        <Check className="w-3.5 h-3.5" /> Approve
                      </button>
                    )}
                    {ad.status === 'approved' && (
                      <button
                        className="flex-1 flex items-center justify-center gap-1 text-xs py-2 rounded-lg bg-amber-50 text-amber-800"
                        onClick={() => updateAd(ad.id, 'pending')}
                      >
                        Unapprove
                      </button>
                    )}
                    <button
                      className="flex-1 flex items-center justify-center gap-1 text-xs py-2 rounded-lg bg-gray-50 text-muted hover:bg-gray-100"
                      onClick={() => {
                        setEditingId(ad.id);
                        setEditForm({
                          id: ad.id,
                          headline: ad.headline || '',
                          copy_text: ad.copy_text,
                          image_url: ad.image_url || '',
                          ad_format: normalizeFormat(ad),
                          cards: cardsFromAd(ad),
                          bulk_urls: (ad.media_payload?.cards || [])
                            .map((card) => card.product_url || card.link || '')
                            .filter(Boolean)
                            .join('\n'),
                        });
                      }}
                    >
                      <Pencil className="w-3.5 h-3.5" /> Edit all
                    </button>
                    <button
                      className="p-2 rounded-lg bg-red-50 text-red-600 hover:bg-red-100"
                      onClick={() => handleDeleteAd(ad.id)}
                      aria-label="Delete ad"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {approvedCount > 0 && (
        <div className="mt-8 card p-6 text-center space-y-3">
          <p className="font-medium">
            {approvedCount} creative{approvedCount > 1 ? 's' : ''} approved
            {Object.keys(approvedByFormat).length > 0 && (
              <span className="text-muted font-normal">
                {' '}
                (
                {Object.entries(approvedByFormat)
                  .map(([f, c]) => `${c} ${META_AD_FORMATS[f as AdFormat]?.shortLabel || f}`)
                  .join(' · ')}
                )
              </span>
            )}
          </p>
          <p className="text-sm text-muted">
            Next: launch your approved creatives in the campaign wizard.
          </p>
          <button
            type="button"
            className="btn-primary inline-flex items-center gap-2 font-bold py-2.5 px-6"
            onClick={() => goToCampaignLaunch(selectedLibraryAds)}
          >
            <Rocket className="w-4 h-4" /> Launch campaign →
          </button>
        </div>
      )}
        </Step2Studio>
      )}

      {/* Floating launch CTA */}
      {activeStep === 'step2_our_counter_ads' && approvedCount > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-[var(--meta-blue)] text-white px-6 py-3.5 rounded-2xl shadow-2xl flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-white/20 text-white text-xs font-bold flex items-center justify-center">
              {approvedCount}
            </span>
            <p className="text-xs font-semibold">Approved — ready to launch</p>
          </div>
          <button
            type="button"
            className="bg-white text-[var(--meta-blue)] text-xs py-2.5 px-5 font-bold rounded-lg shadow flex items-center gap-1.5"
            onClick={() => goToCampaignLaunch(selectedLibraryAds)}
          >
            <Rocket className="w-4 h-4" /> Launch campaign →
          </button>
        </div>
      )}

      {/* Floating Notification Toast */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900 text-white p-4 rounded-xl shadow-2xl border border-purple-500/30 flex items-center gap-3 animate-in slide-in-from-bottom-5 duration-200">
          <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
          <p className="text-xs font-medium leading-relaxed">{toastMessage}</p>
        </div>
      )}
    </div>
  );
}
