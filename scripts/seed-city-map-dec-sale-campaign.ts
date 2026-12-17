/**
 * Seed Divyaprabha Dec Sale · City Map draft (Sales/Purchase).
 * Uploads 8 clean creatives, creates draft meta_campaigns row. Does NOT push to Meta.
 *
 * Also prints Pixel / CAPI readiness and optionally sends a test Purchase (AdForge → Meta).
 *
 *   npx tsx scripts/seed-city-map-dec-sale-campaign.ts
 *   SKIP_CAPI_TEST=1 npx tsx scripts/seed-city-map-dec-sale-campaign.ts
 */
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import {
  sendCapiEvents,
  shopifyOrderToCapiPurchase,
  estimateEmq,
} from '../src/lib/meta-optimize/capi';
import { retrieveToken } from '../src/lib/meta';

config({ path: path.join(process.cwd(), '.env.local') });
config({ path: path.join(process.cwd(), '.env') });

const CAMPAIGN_NAME = 'Sales · Dec Sale · City Map · Divyaprabha';
const STORE_HOME = 'https://divyaprabhafoods.com';
const DESTINATION = 'https://divyaprabhafoods.com/collections/all';
const DAILY_BUDGET = 500;
const SKIP_CAPI_TEST = process.env.SKIP_CAPI_TEST === '1';

const CREATIVE_DIR = path.join(
  process.cwd(),
  'public/campaigns/divyaprabha-dec-sale-city-map'
);

/** Distinct hooks for Andromeda (avoid near-duplicate copy). */
const CREATIVES = [
  {
    file: '0_Hero_Saurashtra_Special_Pickles-clean.jpg',
    headline: '7 Cities · 7 Swad',
    product: 'Saurashtra Special Pickles',
    angle: 'city-map-hero',
    copy:
      'Saurashtra Special Pickles — 7 cities, 7 swad, straight from Saurashtra kitchens. Dec Sale: ₹749 · 10% off · free jars on ₹1800+. Shop the full range.',
  },
  {
    file: '1_Rajkot_Special_Mango-clean.jpg',
    headline: 'Rajkot Special Mango',
    product: 'Special Mango Pickle',
    angle: 'city-rajkot',
    copy:
      'Rajkot Special — Special Mango Pickle from Saurashtra kitchens. Dec Sale ₹749 · 10% off · free jars on ₹1800+. Shop now at Divyaprabha Foods.',
  },
  {
    file: '2_Junagadh_Gor_Keri-clean.jpg',
    headline: 'Junagadh Gor Keri',
    product: 'Gor Keri Pickle',
    angle: 'city-junagadh',
    copy:
      'Junagadh Special — Gor Keri jaggery mango pickle. Dec Sale: shop Saurashtra pickles with 10% off from ₹749. Free jars on ₹1800+.',
  },
  {
    file: '3_Bhavnagar_Katka_Keri-clean.jpg',
    headline: 'Bhavnagar Katka Keri',
    product: 'Katka Keri Pickle',
    angle: 'city-bhavnagar',
    copy:
      'Bhavnagar Special — crunchy Katka Keri pickle. Dec Sale at Divyaprabha: ₹749 · 10% off · free jars on ₹1800+. Taste of Saurashtra.',
  },
  {
    file: '4_Jamnagar_Gunda_Keri-clean.jpg',
    headline: 'Jamnagar Gunda Keri',
    product: 'Gunda Keri Pickle',
    angle: 'city-jamnagar',
    copy:
      'Jamnagar Special — Gunda Keri (lasoda) pickle from Saurashtra. Dec Sale offers live. Shop the City Map range at Divyaprabha Foods.',
  },
  {
    file: '5_Porbandar_Chana_Keri_Methi-clean.jpg',
    headline: 'Porbandar Methia',
    product: 'Chana Keri Methi Pickle',
    angle: 'city-porbandar',
    copy:
      'Porbandar Special — Chana Keri Methi pickle. Dec Sale: ₹749 · 10% off · free jars on ₹1800+. Authentic Saurashtra methia keri.',
  },
  {
    file: '6_Morbi_Chhundo-clean.jpg',
    headline: 'Morbi Special Chhundo',
    product: 'Chhundo Pickle',
    angle: 'city-morbi',
    copy:
      'Morbi Special — sweet Chhundo shredded mango. Dec Sale at Divyaprabha Foods. ₹749 · 10% off · free jars on ₹1800+.',
  },
  {
    file: '7_Veraval_Sweet_Mango-clean.jpg',
    headline: 'Veraval Sweet Mango',
    product: 'Sweet Mango Pickle',
    angle: 'city-veraval',
    copy:
      'Veraval Special — Sweet Mango pickle from the coast of Saurashtra. Dec Sale: shop now · free jars on ₹1800+.',
  },
];

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');

  for (const c of CREATIVES) {
    const p = path.join(CREATIVE_DIR, c.file);
    if (!existsSync(p)) throw new Error(`Missing creative: ${p}`);
  }

  const admin = createClient(url, key, { auth: { persistSession: false } });

  const { data: stores, error: storeError } = await admin
    .from('stores')
    .select('id, user_id, name, website_url, agent_settings')
    .ilike('website_url', '%divyaprabha%');
  if (storeError) throw new Error(storeError.message);
  if (!stores?.length) throw new Error('No Divyaprabha store found');

  const { data: owners } = await admin
    .from('meta_campaigns')
    .select('user_id')
    .in(
      'user_id',
      stores.map((row) => row.user_id)
    );
  const ownerId = owners?.[0]?.user_id;
  const store = stores.find((row) => row.user_id === ownerId) || stores[0];

  // --- Tracking readiness ---
  let accountQuery = admin
    .from('ad_accounts')
    .select(
      'id, pixel_id, pixel_name, page_id, page_name, access_token_encrypted, store_id, meta_ad_account_id'
    )
    .eq('user_id', store.user_id);
  accountQuery = accountQuery.eq('store_id', store.id);
  let { data: adAccount } = await accountQuery.maybeSingle();
  if (!adAccount) {
    const fallback = await admin
      .from('ad_accounts')
      .select(
        'id, pixel_id, pixel_name, page_id, page_name, access_token_encrypted, store_id, meta_ad_account_id'
      )
      .eq('user_id', store.user_id)
      .not('pixel_id', 'is', null)
      .order('connected_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    adAccount = fallback.data;
  }

  const { data: capiLogs } = await admin
    .from('capi_event_logs')
    .select('event_id, ok, dry_run, error, created_at, estimated_emq, payload')
    .eq('user_id', store.user_id)
    .eq('store_id', store.id)
    .order('created_at', { ascending: false })
    .limit(10);

  const tracking = ((store.agent_settings as Record<string, unknown>)?.tracking ||
    {}) as Record<string, unknown>;

  const liveOk = (capiLogs || []).find(
    (r) =>
      r.ok &&
      !String(r.event_id || '').startsWith('adforge-test-') &&
      !(r.payload as { _source?: string } | null)?._source?.includes('test')
  );
  const testOk = (capiLogs || []).find(
    (r) => String(r.event_id || '').startsWith('adforge-test-') && r.ok
  );

  const trackingReport: Record<string, unknown> = {
    store_id: store.id,
    store_name: store.name,
    pixel_linked: !!adAccount?.pixel_id,
    pixel_id: adAccount?.pixel_id || null,
    pixel_name: adAccount?.pixel_name || null,
    page_id: adAccount?.page_id || null,
    page_name: adAccount?.page_name || null,
    capi_enabled: !!tracking.capi_enabled,
    emq_score: tracking.emq_score ?? null,
    last_live_capi: liveOk?.created_at || null,
    last_test_capi: testOk?.created_at || null,
    recommended_webhook: `https://adforge.arhamtechnology.com/api/webhooks/shopify/capi?store_id=${store.id}`,
  };
  console.log('\n=== TRACKING ===');
  console.log(JSON.stringify(trackingReport, null, 2));

  if (!SKIP_CAPI_TEST) {
    let accessToken: string | null = null;
    if (adAccount?.access_token_encrypted) {
      try {
        accessToken = retrieveToken(adAccount.access_token_encrypted);
      } catch {
        accessToken = null;
      }
    }
    const pixelId = adAccount?.pixel_id || process.env.META_PIXEL_ID || null;
    if (!pixelId) {
      console.log('\nCAPI test skipped: no pixel_id on ad account');
    } else {
      const testId = `adforge-test-${Date.now()}`;
      const fakeOrder = {
        id: testId,
        order_number: 999001,
        email: 'capi-test@adforge.local',
        phone: '+919999999999',
        total_price: '1.00',
        currency: 'INR',
        landing_site: DESTINATION,
        customer: {
          email: 'capi-test@adforge.local',
          phone: '+919999999999',
          first_name: 'AdForge',
          last_name: 'Test',
        },
        billing_address: {
          city: 'Rajkot',
          province_code: 'GJ',
          zip: '360001',
          country_code: 'IN',
        },
        line_items: [{ product_id: 'city-map-test', quantity: 1 }],
      };
      const event = shopifyOrderToCapiPurchase(fakeOrder as never, {
        eventSourceUrl: DESTINATION,
      });
      event.eventId = testId;
      const result = await sendCapiEvents({
        pixelId,
        accessToken: accessToken || process.env.META_CAPI_ACCESS_TOKEN || null,
        events: [event],
        testEventCode: process.env.META_CAPI_TEST_EVENT_CODE || null,
      });
      await admin.from('capi_event_logs').insert({
        user_id: store.user_id,
        store_id: store.id,
        event_name: 'Purchase',
        event_id: testId,
        dry_run: result.dryRun,
        ok: result.ok,
        estimated_emq: result.estimatedEmq ?? estimateEmq(event.userData),
        payload: { ...(result.payload as object), _source: 'adforge_test_city_map_seed' },
        meta_response: result.metaResponse || null,
        error: result.error || null,
      });
      if (result.ok) {
        const prev = (store.agent_settings as Record<string, unknown>) || {};
        const prevTracking = (prev.tracking as Record<string, unknown>) || {};
        await admin
          .from('stores')
          .update({
            agent_settings: {
              ...prev,
              tracking: {
                ...prevTracking,
                capi_test_ok: true,
                capi_verified_at: new Date().toISOString(),
                capi_enabled: prevTracking.capi_enabled || !result.dryRun,
                emq_score: result.estimatedEmq ?? prevTracking.emq_score,
              },
            },
          })
          .eq('id', store.id)
          .eq('user_id', store.user_id);
      }
      console.log('\n=== CAPI TEST ===');
      console.log(
        JSON.stringify(
          {
            ok: result.ok,
            dryRun: result.dryRun,
            eventId: testId,
            estimatedEmq: result.estimatedEmq,
            error: result.error || null,
          },
          null,
          2
        )
      );
    }
  }

  // --- Idempotent draft ---
  const { data: existing } = await admin
    .from('meta_campaigns')
    .select('id, name, status, ad_ids, budget')
    .eq('user_id', store.user_id)
    .eq('name', CAMPAIGN_NAME)
    .limit(1);
  if (existing?.length) {
    console.log(
      '\n=== CAMPAIGN ===',
      JSON.stringify({
        skipped: true,
        campaign_id: existing[0].id,
        status: existing[0].status,
        budget: existing[0].budget,
        ads: existing[0].ad_ids?.length || 0,
      })
    );
    return;
  }

  const { data: inputs, error: inputError } = await admin
    .from('campaigns_input')
    .select('id, website_url, store_id')
    .eq('user_id', store.user_id)
    .order('created_at', { ascending: false })
    .limit(1);
  if (inputError) throw new Error(inputError.message);

  let campaignInputId = inputs?.[0]?.id as string | undefined;
  if (!campaignInputId) {
    const created = await admin
      .from('campaigns_input')
      .insert({
        user_id: store.user_id,
        store_id: store.id,
        website_url: STORE_HOME,
      })
      .select('id')
      .single();
    if (created.error || !created.data) {
      throw new Error(created.error?.message || 'Could not create campaign input');
    }
    campaignInputId = created.data.id;
  }

  const { data: lastVariant } = await admin
    .from('generated_ads')
    .select('variant_number')
    .eq('campaign_input_id', campaignInputId)
    .order('variant_number', { ascending: false })
    .limit(1);
  let variant = Number(lastVariant?.[0]?.variant_number || 0);

  const adIds: string[] = [];
  for (const creative of CREATIVES) {
    const filePath = path.join(CREATIVE_DIR, creative.file);
    const bytes = readFileSync(filePath);
    variant += 1;
    const slug = creative.headline.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const objectPath = `${store.user_id}/city-map-dec-sale/${variant}-${slug}.jpg`;
    const uploaded = await admin.storage.from('creative-assets').upload(objectPath, bytes, {
      contentType: 'image/jpeg',
      cacheControl: '31536000',
      upsert: true,
    });
    if (uploaded.error) throw new Error(`Upload ${creative.headline}: ${uploaded.error.message}`);
    const imageUrl = admin.storage.from('creative-assets').getPublicUrl(objectPath).data.publicUrl;

    const inserted = await admin
      .from('generated_ads')
      .insert({
        campaign_input_id: campaignInputId,
        variant_number: variant,
        copy_text: creative.copy,
        image_url: imageUrl,
        status: 'approved',
        ad_format: 'single_image',
        headline: creative.headline.slice(0, 40),
        angle: creative.angle,
        media_payload: {
          manual: true,
          aspect: '1:1',
          placement: 'feed',
          destination_url: DESTINATION,
          product_name: creative.product,
          product_images: [imageUrl],
          carousel_source: 'manual',
          city_map_dec_sale: true,
        },
      })
      .select('id')
      .single();
    if (inserted.error || !inserted.data) {
      throw new Error(inserted.error?.message || `Insert failed for ${creative.headline}`);
    }
    adIds.push(inserted.data.id);
    console.log(`ad ${creative.headline} → ${DESTINATION}`);
  }

  const campaign = await admin
    .from('meta_campaigns')
    .insert({
      user_id: store.user_id,
      store_id: store.id,
      name: CAMPAIGN_NAME,
      website_url: DESTINATION,
      budget: DAILY_BUDGET,
      objective: 'OUTCOME_SALES',
      status: 'draft',
      meta_campaign_id: null,
      ad_set_id: null,
      ad_ids: adIds,
      launch_config: {
        audience: {
          countries: ['IN'],
          age_min: 21,
          age_max: 55,
          gender: 'all',
          locations: 'Mumbai, Delhi, Bengaluru, Hyderabad, Pune, Ahmedabad, Rajkot, Surat',
          interests:
            'Indian cuisine, Homemade food, Cooking, Organic food, Online shopping, Gifting',
          cta: 'SHOP_NOW',
        },
        budget_type: 'daily',
        cta: 'SHOP_NOW',
        website_url: DESTINATION,
        placements: { reels: true, ig_feed: true, fb_feed: true, stories: true },
        format_mix: { single_image: adIds.length },
        meta_synced: false,
        ad_count: adIds.length,
        template: 'festive-sale',
        note:
          'Dec Sale City Map pack (hero + 7 cities). Draft only — no Meta push. Destination collections/all.',
      },
    })
    .select('id, name, status, budget')
    .single();
  if (campaign.error || !campaign.data) {
    throw new Error(campaign.error?.message || 'Campaign insert failed');
  }

  console.log(
    '\n=== CAMPAIGN ===',
    JSON.stringify(
      {
        campaign_id: campaign.data.id,
        name: campaign.data.name,
        status: campaign.data.status,
        budget: campaign.data.budget,
        ads: adIds.length,
        store: store.name,
        destination: DESTINATION,
        meta_push: false,
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
