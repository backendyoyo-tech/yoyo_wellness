import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { requireChanged } from '../../common/utils/http.js';
import type {
  CatalogueStatus,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import { adminService } from './catalogue.repository.js';
import type { serviceInput, serviceUpdate } from './catalogue.validation.js';

function serviceData({
  imageIds,
  variants,
  addOns,
  branches,
  requirements,
  relatedIds,
  ...fields
}: z.infer<typeof serviceInput>) {
  return {
    fields,
    variants,
    relations: {
      images: {
        create: imageIds.map((mediaId, sortOrder) => ({ mediaId, sortOrder })),
      },
      addOns: { create: addOns },
      branches: { create: branches },
      requirements: { create: requirements },
      related: {
        create: relatedIds.map((relatedId, sortOrder) => ({
          relatedId,
          sortOrder,
        })),
      },
    },
  };
}

export function createService(
  db: PrismaClient,
  input: z.infer<typeof serviceInput>,
  by: ReturnType<typeof actor>,
) {
  const { fields, variants, relations } = serviceData(input);
  return db.$transaction(async (tx) => {
    const service = await tx.service.create({
      data: { ...fields, ...relations, variants: { create: variants } },
      include: adminService,
    });
    await audit(tx, by, 'SERVICE_CREATE', 'Service', service.id);
    return service;
  });
}

export function updateService(
  db: PrismaClient,
  id: string,
  { version, ...input }: z.infer<typeof serviceUpdate>,
  by: ReturnType<typeof actor>,
) {
  if (input.relatedIds.includes(id)) throw new HttpError('INVALID_REQUEST');
  const { fields, variants, relations } = serviceData(input);

  return db.$transaction(async (tx) => {
    const where = { id, version, status: { not: 'ARCHIVED' } } as const;
    const result = await tx.service.updateMany({
      where,
      data: { ...fields, version: { increment: 1 } },
    });
    requireChanged(result.count);
    await tx.serviceImage.deleteMany({ where: { serviceId: id } });
    await tx.serviceVariant.deleteMany({
      where: {
        serviceId: id,
        name: variants.length
          ? { notIn: variants.map(({ name }) => name) }
          : undefined,
      },
    });
    for (const variant of variants) {
      await tx.serviceVariant.upsert({
        where: { serviceId_name: { serviceId: id, name: variant.name } },
        create: { ...variant, serviceId: id },
        update: {
          durationMinutes: variant.durationMinutes,
          priceMinor: variant.priceMinor,
        },
      });
    }
    await tx.serviceAddOn.deleteMany({ where: { serviceId: id } });
    await tx.branchService.deleteMany({ where: { serviceId: id } });
    await tx.serviceResourceRequirement.deleteMany({
      where: { serviceId: id },
    });
    await tx.relatedService.deleteMany({ where: { sourceId: id } });
    const service = await tx.service.update({
      where: { id },
      data: relations,
      include: adminService,
    });
    await audit(tx, by, 'SERVICE_UPDATE', 'Service', id);
    return service;
  });
}

export function changeStatus(
  db: PrismaClient,
  id: string,
  version: number,
  status: CatalogueStatus,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    const result = await tx.service.updateMany({
      where: { id, version, status: { not: 'ARCHIVED' } },
      data: { status, version: { increment: 1 } },
    });
    requireChanged(result.count);
    await audit(tx, by, `SERVICE_${status}`, 'Service', id);
    return tx.service.findUniqueOrThrow({
      where: { id },
      include: adminService,
    });
  });
}
