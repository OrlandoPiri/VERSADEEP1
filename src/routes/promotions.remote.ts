import { query, form, prerender, command, getRequestEvent } from '$app/server';
import * as v from 'valibot';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import {
  eq,
  and,
  or,
  ilike,
  gte,
  lte,
  desc,
  asc,
  sql,
  count as drizzleCount
} from 'drizzle-orm';
import {
  promotions,
  likes,
  comments,
  merchants,
  businesses
} from '$lib/server/db/schema';
import { v2 as cloudinary } from 'cloudinary';
import {
  CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET
} from '$env/static/private';
import { generateSlug } from '$lib/utils/slug';
import { normalizeCity } from '$lib/utils/location';

// --- CLOUDINARY CONFIG ---
cloudinary.config({
  cloud_name: CLOUDINARY_CLOUD_NAME,
  api_key: CLOUDINARY_API_KEY,
  api_secret: CLOUDINARY_API_SECRET
});

// --- SCHEMAS ---

const cursorSchema = v.object({
  featured: v.boolean(),
  verified: v.boolean(),
  endDate: v.string(),
  createdAt: v.string(),
  id: v.number()
});

const createPromotionSchema = v.object({
  // merchantName: v.pipe(v.string(), v.nonEmpty('Nome do negócio é obrigatório')),
  // merchantLogoUrl: v.optional(v.string()),
  businessId: v.optional(v.string()),
  title: v.pipe(v.string(), v.nonEmpty()),
  description: v.optional(v.string()),
  discountPercentage: v.optional(v.string()),
  startDate: v.string(),
  endDate: v.string(),
  openHours: v.optional(v.string()),
  locationAddress: v.optional(v.string()),
  contactPhone: v.optional(v.string()),
  contactWhatsapp: v.optional(v.string()),
  contactEmail: v.optional(v.string()),
  imageUrls: v.optional(v.string()),
  paymentMethods: v.optional(v.string()),
  terms: v.optional(v.string()),
  tags: v.optional(v.string()), // comma-separated tag slugs e.g. 'black-friday,summer'
  category: v.optional(v.string()),
  merchantId: v.optional(v.string())
});

// Search input schema
const searchSchema = v.object({
  query: v.optional(v.string()),
  category: v.optional(v.string()),
  city: v.optional(v.string()),
  merchant: v.optional(v.string()),
  tags: v.optional(v.string()), // comma-separated
  featured: v.optional(v.boolean()),
  sponsored: v.optional(v.boolean()),
  endingSoon: v.optional(v.boolean()),
  minDiscount: v.optional(v.number()),
  sort: v.optional(v.picklist(['smart', 'newest', 'discount', 'ending'])),
  limit: v.optional(v.number()),
  offset: v.optional(v.number())
});

// --- SHARED HELPERS added in the night 27to28/July/26---
 
/**
 * Numeric ID coming from a <form> submission.
 *
 * FormData always serializes values as strings — even a hidden
 * <input value={someNumber}> arrives server-side as "42", never 42.
 * v.number() does NOT coerce, it only checks typeof === 'number', so it
 * rejects that string outright and validation fails *before* the form
 * handler ever runs. Any `form()` (not `query()`) that needs an id must
 * use this instead of a bare v.number().
 *
 * query()/query.batch() are unaffected — those are called directly from
 * code with real JS values (e.g. getPromotionById(42)), not parsed from
 * FormData, so v.number() there is correct as-is.
 */
const numericId = (message = 'ID inválido') =>
  v.pipe(v.string(), v.nonEmpty(message), v.transform(Number), v.finite(message));

// --- UPLOAD SIGNATURE ---
export const getUploadSignature = query(
  v.object({ folder: v.optional(v.string(), 'promotions') }),
  async ({ folder }) => {
    const timestamp = Math.round(new Date().getTime() / 1000);
    const signature = cloudinary.utils.api_sign_request(
      { timestamp, folder },
      CLOUDINARY_API_SECRET
    );
    return {
      signature,
      timestamp,
      apiKey: CLOUDINARY_API_KEY,
      cloudName: CLOUDINARY_CLOUD_NAME,
      folder
    };
  }
);

// --- QUERIES ---

export const getPromoStats = prerender(async () => {
  const [result] = await db
    .select({ value: drizzleCount() })
    .from(promotions)
    .where(eq(promotions.status, 'active'));
  return {
    totalActive: result?.value ?? 0,
    lastUpdated: new Date().toISOString()
  };
});

// Shared column selection — keeps getPromotions and searchPromotions in sync
//
// NOTE: `category` was previously missing from this list entirely, which
// meant p.category was always undefined client-side regardless of what was
// stored in the DB — the Edit page had no way to even know a promotion's
// current category, let alone preserve it. Added below.
const promotionColumns = {
  id: promotions.id,
  merchantId: promotions.merchantId,
  slug: promotions.slug,
  title: promotions.title,
  description: promotions.description,
  discountPercentage: promotions.discountPercentage,
  city: promotions.city,
  category: promotions.category,
  tags: promotions.tags,
  startDate: promotions.startDate,
  endDate: promotions.endDate,
  openHours: promotions.openHours,
  location: promotions.location,
  contact: promotions.contact,
  imageUrls: promotions.imageUrls,
  videoUrl: promotions.videoUrl,
  paymentMethods: promotions.paymentMethods,
  terms: promotions.terms,
  status: promotions.status,
  featured: promotions.featured,
  sponsored: promotions.sponsored,
  verified: promotions.verified,
  authorRole: promotions.authorRole,
  createdAt: promotions.createdAt,
  updatedAt: promotions.updatedAt,
  // merchantName: merchants.businessName,
  // merchantLogo: merchants.logo
  businessId: promotions.businessId,
  businessName: businesses.name,
  businessLogo: businesses.logoUrl
};

/**
 * getPromotions — ranked home feed with cursor pagination.
 * Unchanged behaviour from before — used when no search params are active.
 */
export const getPromotions = query(v.optional(cursorSchema), async (cursor) => {
  let baseQuery = db
    .select(promotionColumns)
    .from(promotions)
    .leftJoin(merchants, eq(merchants.id, promotions.merchantId))
    .leftJoin(businesses, eq(businesses.id, promotions.businessId))
    .where(eq(promotions.status, 'active'))
    .$dynamic();

  if (cursor) {
    const { featured, verified, createdAt, endDate, id } = cursor;
    baseQuery = baseQuery.where(
      sql`(featured, verified, created_at, end_date, id) > (
        ${featured},
        ${verified},
        ${endDate}::timestamp,
        ${createdAt}::timestamp,
        ${id}
      )`
    );
  }

  const items = await baseQuery
    .orderBy(
      desc(promotions.featured),
      desc(promotions.verified),
      desc(promotions.createdAt),
      asc(promotions.endDate),
      desc(promotions.id)
    )
    .limit(30);

  return {
    items,
    nextCursor:
      items.length === 20
        ? {
            featured: items[19].featured,
            verified: items[19].verified,
            endDate: items[19].endDate.toISOString(),
            createdAt: items[19].createdAt.toISOString(),
            id: items[19].id
          }
        : null
  };
});

/**
 * searchPromotions — text search + filters + location-aware smart sort.
 *
 * Text search: ILIKE across title, description, merchant name, location.address.
 * All conditions are composed dynamically — add more filters without restructuring.
 *
 * Smart sort priority:
 *   1. city match (user's selected city floats to top, others still visible)
 *   2. featured
 *   3. sponsored
 *   4. discountPercentage DESC
 *   5. createdAt DESC
 *
 * Tags: @> (jsonb containment) via GIN index. All supplied tags must match (AND).
 *
 * Future upgrade path: replace the ILIKE or() block with a tsvector column
 * + to_tsquery — the rest of the query stays identical.
 */
export const searchPromotions = query(searchSchema, async (input) => {
  const {
    query: q,
    category,
    city,
    merchant: merchantFilter,
    tags: tagsFilter,
    featured: featuredFilter,
    sponsored: sponsoredFilter,
    endingSoon,
    minDiscount,
    sort = 'smart',
    limit = 20,
    offset = 0
  } = input ?? {};

  const userCity = city || 'maputo';

  // Build conditions dynamically
  const conditions = [eq(promotions.status, 'active')];

  // Text search — four fields, OR'd together
  if (q && q.trim().length > 0) {
    const term = `%${q.trim()}%`;
    conditions.push(
      or(
        ilike(promotions.title, term),
        ilike(promotions.description, term),
        ilike(merchants.businessName, term),
        // location is jsonb — cast address subfield to text for ILIKE
        sql`${promotions.location}->>'address' ILIKE ${term}`
      )!
    );
  }

  if (category && category !== 'all') {
    conditions.push(eq(promotions.category, category));
  }
  // if (city) conditions.push(eq(promotions.city, city));
  if (merchantFilter)
    conditions.push(ilike(merchants.businessName, `%${merchantFilter}%`));
  if (featuredFilter) conditions.push(eq(promotions.featured, true));
  if (sponsoredFilter) conditions.push(eq(promotions.sponsored, true));

  if (endingSoon) {
    const threeDays = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    conditions.push(lte(promotions.endDate, threeDays));
  }

  if (minDiscount !== undefined && minDiscount > 0) {
    conditions.push(gte(promotions.discountPercentage, minDiscount));
  }

  // Tags filter — ALL supplied tags must be present in the promotion's tags array
  if (tagsFilter && tagsFilter.trim().length > 0) {
    const tagArray = tagsFilter
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (tagArray.length > 0) {
      conditions.push(
        sql`${promotions.tags} @> ${JSON.stringify(tagArray)}::jsonb`
      );
    }
  }

  const orderBy = (() => {
    switch (sort) {
      case 'newest':
        return [desc(promotions.createdAt)];
      case 'discount':
        return [
          desc(promotions.discountPercentage),
          desc(promotions.createdAt)
        ];
      case 'ending':
        return [asc(promotions.endDate)];
      case 'smart':
      default:
        return [
          // CASE gives 1 for city match → DESC puts them first, others still visible
          sql`CASE WHEN ${promotions.city} = ${userCity} THEN 1 ELSE 0 END DESC`,
          desc(promotions.featured),
          desc(promotions.sponsored),
          desc(promotions.verified),
          desc(promotions.createdAt),
          desc(promotions.discountPercentage),
        ];
    }
  })();

  const items = await db
    .select(promotionColumns)
    .from(promotions)
    .leftJoin(merchants, eq(merchants.id, promotions.merchantId))
    .leftJoin(businesses, eq(businesses.id, promotions.businessId))
    .where(and(...conditions))
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  const [{ total }] = await db
    .select({ total: drizzleCount() })
    .from(promotions)
    .leftJoin(merchants, eq(merchants.id, promotions.merchantId))
    .leftJoin(businesses, eq(businesses.id, promotions.businessId))

    .where(and(...conditions));

  return { items, total: Number(total), offset, limit };
});

export const getPromotionById = query(v.number(), async (id) => {
  const [row] = await db
    .select(promotionColumns)
    .from(promotions)
    .leftJoin(merchants, eq(merchants.id, promotions.merchantId))
    .leftJoin(businesses, eq(businesses.id, promotions.businessId))
    .where(eq(promotions.id, id))
    .limit(1);
  if (!row) error(404, 'Promotion not found');
  console.log('PROMOTION ROW', row);
  return row;
});

export const getPromotionsByIds = query.batch(v.number(), async (ids) => {
  const items = await db
    .select(promotionColumns)
    .from(promotions)
    .leftJoin(merchants, eq(merchants.id, promotions.merchantId))
    .leftJoin(businesses, eq(businesses.id, promotions.businessId))
    .where(sql`id = ANY(${ids})`);
  const lookup = new Map(items.map((p) => [p.id, p]));
  return (id: number) => lookup.get(id);
});

// Remote query to fetch all businesses for the logged-in merchant
// ─────────────────────────────────────────────
// BUSINESSES
// ─────────────────────────────────────────────

export const getMerchantBusinesses = query(async () => {
  const event = getRequestEvent();

  const user = event.locals.user;

  if (!user) {
    return [];
  }

  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.userId, user.id))
    .limit(1);

  if (!merchant) {
    return [];
  }

  return await db
    .select()
    .from(businesses)
    .where(eq(businesses.merchantId, merchant.id))
    .orderBy(desc(businesses.id));
});

// --- ACTIONS ---
// Remote command to create a new business (store) for the logged-in merchant

export const createBusiness = command(
  v.object({
    name: v.pipe(v.string(), v.nonEmpty()),
    logoUrl: v.optional(v.string()),
    address: v.optional(v.string()),
    phone: v.optional(v.string()),
    whatsapp: v.optional(v.string()),
    email: v.optional(v.string())
  }),

  async (data) => {
    const event = getRequestEvent();

    const user = event.locals.user;

    if (!user) {
      error(401, 'Não autenticado');
    }

    let [merchant] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.userId, user.id))
      .limit(1);

    // Auto-create merchant row if normal user
    if (!merchant) {
      const [createdMerchant] = await db
        .insert(merchants)
        .values({
          userId: user.id,
          businessName: data.name,
          logo: data.logoUrl || null,
          verified: false
        })
        .returning();

      merchant = createdMerchant;
    }

    const [business] = await db
      .insert(businesses)
      .values({
        merchantId: merchant.id,
        name: data.name,
        logoUrl: data.logoUrl || null,
        address: data.address || null,
        phone: data.phone || null,
        whatsapp: data.whatsapp || null,
        email: data.email || null
      })
      .returning();

    return business;
  }
);

export const createPromotion = form(createPromotionSchema, async (data) => {
  const event = getRequestEvent();

  const user = event?.locals?.user;

  if (!user) {
    error(401, 'Não autenticado');
  }

  // ─────────────────────────────────────────────
  // Merchant account
  // ─────────────────────────────────────────────

  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.userId, user.id))
    .limit(1);

  if (!merchant) {
    error(403, 'Conta do comerciante não encontrada');
  }

  // ─────────────────────────────────────────────
  // Business validation
  // ─────────────────────────────────────────────

  const businessId = Number(data.businessId);

  if (!businessId || isNaN(businessId)) {
    error(400, 'Business inválido');
  }

  const [business] = await db
    .select()
    .from(businesses)
    .where(
      and(eq(businesses.id, businessId), eq(businesses.merchantId, merchant.id))
    )
    .limit(1);

  if (!business) {
    error(403, 'Business não encontrado');
  }

  // ─────────────────────────────────────────────
  // Transform fields
  // ─────────────────────────────────────────────

  const finalPaymentMethods = data.paymentMethods
    ? data.paymentMethods.split(',').filter(Boolean)
    : [];

  const finalImageUrls = data.imageUrls
    ? data.imageUrls.split(',').filter(Boolean)
    : [];

  const finalOpenHours = data.openHours ? JSON.parse(data.openHours) : null;

  const finalTags = data.tags
    ? data.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  const city = normalizeCity(data.locationAddress || '');

  const isTrusted = user.role === 'merchant' || user.role === 'admin';

  const rawCategory = data.category as string;

  const category = rawCategory && rawCategory !== 'all' ? rawCategory : 'other';

  // ─────────────────────────────────────────────
  // Insert promotion
  // ─────────────────────────────────────────────

  const [promo] = await db
    .insert(promotions)
    .values({
      title: data.title,

      description: data.description,

      discountPercentage: data.discountPercentage
        ? Number(data.discountPercentage)
        : null,

      tags: finalTags,

      city,

      category,

      startDate: new Date(data.startDate),

      endDate: new Date(data.endDate),

      openHours: finalOpenHours,

      location: {
        address: data.locationAddress || '',
        lat: 0,
        lng: 0
      },

      contact: {
        phone: data.contactPhone,
        whatsapp: data.contactWhatsapp,
        email: data.contactEmail
      },

      imageUrls: finalImageUrls,

      paymentMethods: finalPaymentMethods,

      terms: data.terms,

      merchantId: merchant.id,

      businessId: business.id,

      status: 'active',

      verified: isTrusted,

      authorRole: user.role === 'admin' ? 'merchant' : user.role
    } as any)
    .returning();

  // ─────────────────────────────────────────────
  // Slug
  // ─────────────────────────────────────────────

  const slug = generateSlug(data.title, business.name, promo.id);

  const [withSlug] = await db
    .update(promotions)
    .set({ slug })
    .where(eq(promotions.id, promo.id))
    .returning();

  return withSlug;
});


export const updatePromotion = form(
  v.object({ id: numericId(), ...createPromotionSchema.entries }),
  async (data) => {
    const event = getRequestEvent();
    const user = event?.locals?.user;

    if (!user) throw error(401);

    const [existing] = await db
      .select()
      .from(promotions)
      .where(eq(promotions.id, data.id))
      .limit(1);

    if (!existing) throw error(404);

    if (user.role !== 'admin') {
      const [merchantRow] = await db
        .select()
        .from(merchants)
        .where(
          and(
            eq(merchants.id, existing.merchantId),
            eq(merchants.userId, user.id)
          )
        )
        .limit(1);
      if (!merchantRow) throw error(403, 'Sem permissão');
    }

    const city = normalizeCity(data.locationAddress || '');
    const finalTags = data.tags
      ? data.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : ((existing.tags as string[]) ?? []);
    // category: same fallback pattern as tags/paymentMethods/imageUrls below —
    // if the form sent a real category, use it; otherwise keep whatever the
    // promotion already had. Previously this key didn't exist in the SET
    // clause at all, so category could never be persisted through an edit.
    const rawCategory = data.category as string | undefined;
    const finalCategory =
      rawCategory && rawCategory !== 'all' ? rawCategory : existing.category;

    // Regenerate slug only if title changed
    // const merchantName = data.merchantName || '';
    // const newSlug = existing.slug
    //   ? data.title !== existing.title
    //     ? generateSlug(data.title, merchantName, data.id)
    //     : existing.slug
    //   : generateSlug(data.title, merchantName, data.id);
    const [business] = await db
      .select()
      .from(businesses)
      .where(eq(businesses.id, existing.businessId!))
      .limit(1);

    const businessName = business?.name || 'business';

    const newSlug = existing.slug
      ? data.title !== existing.title
        ? generateSlug(data.title, businessName, data.id)
        : existing.slug
      : generateSlug(data.title, businessName, data.id);

    try {
      const [updated] = await db
        .update(promotions)
        .set({
          title: data.title,
          description: data.description,
          discountPercentage: data.discountPercentage
            ? Number(data.discountPercentage)
            : null,
          slug: newSlug,
          city,
          tags: finalTags,
          startDate: new Date(data.startDate),
          endDate: new Date(data.endDate),
          openHours: data.openHours
            ? JSON.parse(data.openHours)
            : existing.openHours,
          location: { address: data.locationAddress || '', lat: 0, lng: 0 },
          contact: {
            phone: data.contactPhone,
            whatsapp: data.contactWhatsapp,
            email: data.contactEmail
          },
          imageUrls: data.imageUrls
            ? data.imageUrls.split(',').filter(Boolean)
            : existing.imageUrls,
          paymentMethods: data.paymentMethods
            ? data.paymentMethods.split(',').filter(Boolean)
            : existing.paymentMethods,
          terms: data.terms,
          updatedAt: new Date()
        } as any)
        .where(eq(promotions.id, data.id))
        .returning();

      return { success: true, promotion: updated };
    } catch (err) {
      console.error(err);
      throw error(500, 'Erro ao actualizar promoção');
    }
  }
);


export const deletePromotion = command(
  v.object({ id: v.number() }),
  async ({ id }) => {
    const event = getRequestEvent();
    const user = event?.locals?.user;
    if (!user) error(401);
 
    const [existing] = await db
      .select()
      .from(promotions)
      .where(eq(promotions.id, id))
      .limit(1);
    if (!existing) error(404);
 
    if (user.role !== 'admin') {
      const [merchantRow] = await db
        .select()
        .from(merchants)
        .where(
          and(
            eq(merchants.id, existing.merchantId),
            eq(merchants.userId, user.id)
          )
        )
        .limit(1);
      if (!merchantRow) error(403, 'Sem permissão');
    }
 
    // Remove dependent rows first. Harmless if the FKs already cascade; if
    // they don't, deleting the promotion alone would fail with a FK error.
    // await db.delete(likes).where(eq(likes.promotionId, id)); Already cascading in the schema, but leaving this here in case we ever change that.
    // await db.delete(comments).where(eq(comments.promotionId, id)); Also already cascading.
    await db.delete(promotions).where(eq(promotions.id, id));
    return { success: true };
  }
);

export const toggleLike = command(
  v.object({ promotionId: v.number() }),
  async ({ promotionId }) => {
    const user = getRequestEvent()?.locals?.user;
    if (!user) error(401, 'Inicie sessão para guardar promoções.');

    const [existing] = await db
      .select()
      .from(likes)
      .where(and(eq(likes.userId, user.id), eq(likes.promotionId, promotionId)))
      .limit(1);

    if (existing) {
      await db.delete(likes).where(eq(likes.id, existing.id));
      return { liked: false };
    }

    await db
      .insert(likes)
      .values({ userId: user.id, promotionId })
      .onConflictDoNothing();
    return { liked: true };
  }
);

export const getMyLikedIds = query(async () => {
  const user = getRequestEvent()?.locals?.user;
  if (!user) return [] as number[];
  const rows = await db
    .select({ id: likes.promotionId })
    .from(likes)
    .where(eq(likes.userId, user.id));
  return rows.map((r) => r.id);
});

export const addComment = form(
  v.object({
    promotionId: numericId(),
    content: v.pipe(v.string(), v.nonEmpty())
  }),
  async ({ promotionId, content }) => {
    const user = getRequestEvent()?.locals?.user;
    if (!user) error(401);

    const [comment] = await db
      .insert(comments)
      .values({ userId: user.id, promotionId, content })
      .returning();

    return comment;
  }
);