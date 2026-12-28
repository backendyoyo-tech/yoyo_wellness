import type { Prisma } from '../../generated/prisma/client.js';

const imageSelect = {
  orderBy: { sortOrder: 'asc' },
  select: {
    media: { select: { id: true, url: true, altText: true, kind: true } },
  },
} satisfies Prisma.Service$imagesArgs;

const optionSelect = {
  id: true,
  name: true,
  durationMinutes: true,
  priceMinor: true,
} as const;

const serviceSummary = {
  id: true,
  slug: true,
  name: true,
  description: true,
  durationMinutes: true,
  pricing: true,
  priceMinor: true,
  currency: true,
  featured: true,
} as const;

export const publicService = {
  ...serviceSummary,
  details: true,
  bookingCta: true,
  category: { select: { id: true, slug: true, name: true } },
  images: imageSelect,
  variants: { select: optionSelect, orderBy: { name: 'asc' } },
  addOns: { select: optionSelect, orderBy: { name: 'asc' } },
  branches: {
    where: { branch: { status: 'ACTIVE' } },
    orderBy: [{ branch: { name: 'asc' } }, { branchId: 'asc' }],
    select: {
      branch: { select: { id: true, slug: true, name: true } },
      priceMinor: true,
      currency: true,
    },
  },
  related: {
    where: { related: { status: 'PUBLISHED' } },
    orderBy: { sortOrder: 'asc' },
    select: { related: { select: serviceSummary } },
  },
} satisfies Prisma.ServiceSelect;

export const adminService = {
  category: true,
  images: imageSelect,
  variants: { orderBy: { name: 'asc' } },
  addOns: { orderBy: { name: 'asc' } },
  branches: { orderBy: { branchId: 'asc' } },
  requirements: { orderBy: { code: 'asc' } },
  related: { orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.ServiceInclude;
