import { PrismaClient } from '@prisma/client';
import { searchCatalogWithEmbeddings as retrieve } from '../ai/catalog-retrieval';

/** Compatível com a rota RB-044; a lógica real vive em `src/ai/catalog-retrieval.ts`. */
export async function searchCatalogWithEmbeddings(
  db: PrismaClient,
  queryText: string,
  integrationId: string,
  tenantId?: string
) {
  return retrieve(db, { query: queryText, integrationId, tenantId });
}
