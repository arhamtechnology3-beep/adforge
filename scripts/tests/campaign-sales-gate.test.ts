/**
 * Unit checks for Sales-first launch validation (no network).
 * Run: npx tsx scripts/tests/campaign-sales-gate.test.ts
 */
import { validateCampaignLaunch } from '../../src/lib/campaign-validation';
import { DEFAULT_CAMPAIGN_OBJECTIVE } from '../../src/lib/meta-campaign';
import { getDefaultSalesTemplate } from '../../src/lib/campaign-templates';

let failed = 0;
function assert(cond: boolean, name: string, detail = '') {
  if (cond) console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failed += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

assert(DEFAULT_CAMPAIGN_OBJECTIVE === 'OUTCOME_SALES', 'default_objective_sales');

const tpl = getDefaultSalesTemplate();
assert(tpl.objective === 'OUTCOME_SALES', 'default_template_sales', tpl.id);
assert(tpl.id === 'subscriber-sales', 'subscriber_sales_template');

const baseAds = [
  {
    id: 'ad1',
    copy_text: 'Authentic pickles for your festive thali.',
    headline: 'Shop Divyaprabha',
    image_url: 'https://cdn.example.com/product.jpg',
    status: 'approved' as const,
    ad_format: 'single_image' as const,
  },
];

const salesNoPixel = validateCampaignLaunch({
  input: {
    name: 'Sales test',
    objective: 'OUTCOME_SALES',
    budget: 500,
    website_url: 'https://divyaprabhafoods.com',
    ad_ids: ['ad1'],
    cta: 'SHOP_NOW',
  },
  ads: baseAds,
  meta_connected: true,
  has_pixel: false,
  page_id: '123',
});
assert(!salesNoPixel.can_launch, 'sales_blocked_without_pixel');
assert(
  salesNoPixel.items.some((i) => i.id === 'pixel' && i.status === 'fail'),
  'pixel_item_fail'
);

const salesWithPixel = validateCampaignLaunch({
  input: {
    name: 'Sales test',
    objective: 'OUTCOME_SALES',
    budget: 500,
    website_url: 'https://divyaprabhafoods.com',
    ad_ids: ['ad1'],
    cta: 'SHOP_NOW',
  },
  ads: baseAds,
  meta_connected: true,
  has_pixel: true,
  page_id: '123',
});
assert(salesWithPixel.can_launch, 'sales_ok_with_pixel');
assert(
  salesWithPixel.items.some((i) => i.id === 'pixel' && i.status === 'pass'),
  'pixel_item_pass'
);

const traffic = validateCampaignLaunch({
  input: {
    name: 'Traffic test',
    objective: 'OUTCOME_TRAFFIC',
    budget: 500,
    website_url: 'https://divyaprabhafoods.com',
    ad_ids: ['ad1'],
    cta: 'SHOP_NOW',
  },
  ads: baseAds,
  meta_connected: true,
  has_pixel: false,
  page_id: '123',
});
assert(
  traffic.warnings.some((w) => /Sales|Purchase|ATC/i.test(w)),
  'traffic_warns_prefer_sales'
);

const reelsNoVertical = validateCampaignLaunch({
  input: {
    name: 'Sales reels',
    objective: 'OUTCOME_SALES',
    budget: 500,
    website_url: 'https://divyaprabhafoods.com',
    ad_ids: ['ad1'],
    cta: 'SHOP_NOW',
    audience: {
      placements: { reels: true, ig_feed: true, fb_feed: false, stories: false },
    },
  },
  ads: baseAds,
  meta_connected: true,
  has_pixel: true,
  page_id: '123',
});
assert(reelsNoVertical.can_launch, 'reels_warn_still_launchable');
assert(
  reelsNoVertical.items.some((i) => i.id === 'reels_vertical_creative' && i.status === 'warn'),
  'reels_warns_without_9x16'
);

const reelsWithVideo = validateCampaignLaunch({
  input: {
    name: 'Sales reels video',
    objective: 'OUTCOME_SALES',
    budget: 500,
    website_url: 'https://divyaprabhafoods.com',
    ad_ids: ['ad2'],
    cta: 'SHOP_NOW',
    audience: {
      placements: { reels: true, ig_feed: true, fb_feed: true, stories: true },
    },
  },
  ads: [
    {
      id: 'ad2',
      copy_text: 'Shop authentic Saurashtra flavours.',
      headline: 'Homemade pickle',
      image_url: 'https://cdn.example.com/story.jpg',
      status: 'approved' as const,
      ad_format: 'video' as const,
      media_payload: { aspect: '9:16' },
    },
  ],
  meta_connected: true,
  has_pixel: true,
  page_id: '123',
});
assert(
  reelsWithVideo.items.some((i) => i.id === 'reels_vertical_creative' && i.status === 'pass'),
  'reels_pass_with_video'
);

assert(!!salesWithPixel.andromeda, 'andromeda_attached');
assert(
  salesWithPixel.items.some((i) => i.id === 'andromeda_score'),
  'andromeda_score_item'
);
assert(salesWithPixel.andromeda!.canLaunch, 'single_creative_andromeda_launchable');

const nearDupLaunch = validateCampaignLaunch({
  input: {
    name: 'Near dup pack',
    objective: 'OUTCOME_SALES',
    budget: 500,
    website_url: 'https://divyaprabhafoods.com',
    ad_ids: ['d1', 'd2'],
    cta: 'SHOP_NOW',
  },
  ads: [
    {
      id: 'd1',
      copy_text: 'Family variety pack free shipping today',
      headline: '8 jars for 599',
      image_url: 'https://cdn.example.com/a.jpg',
      status: 'approved',
      ad_format: 'carousel',
    },
    {
      id: 'd2',
      copy_text: 'Family variety pack free shipping now',
      headline: '8 jars for 599',
      image_url: 'https://cdn.example.com/b.jpg',
      status: 'approved',
      ad_format: 'carousel',
    },
  ],
  meta_connected: true,
  has_pixel: true,
  page_id: '123',
});
assert(!nearDupLaunch.can_launch, 'andromeda_blocks_near_duplicates');
assert(
  nearDupLaunch.items.some((i) => i.id === 'andromeda_near_dupes' && i.status === 'fail'),
  'near_dupe_item_fail'
);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nAll campaign sales-gate tests passed.');
