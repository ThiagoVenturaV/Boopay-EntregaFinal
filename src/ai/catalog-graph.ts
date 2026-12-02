import { Prisma, type PrismaClient } from '@prisma/client';
import { normalizeCatalogText } from './embeddings';

export type GraphEntitySpec = {
  kind: 'category' | 'use_case';
  slug: string;
  label: string;
  weight?: number;
};

const GRAPH_INTENT_PATTERN = /\b(kit|kits|conjunto|conjuntos|acessorio|acessorios|compativel|compativeis|montar|equipamento|equipamentos|completo|completa|viagem|acampar|camping|trilha|home office|escritorio|cafe especial|corrida noturna|enxergar no escuro|nao molhar|fazer vitamina)\b/;

const USE_CASE_RULES: Array<{ slug: string; label: string; keywords: RegExp }> = [
  {
    slug: 'cafe-especial',
    label: 'Café Especial & Barista',
    keywords: /\b(cafe|cafeteira|prensa francesa|moedor|chaleira|bico de ganso|barista|xicara|copo termico)\b/,
  },
  {
    slug: 'camping-trilha',
    label: 'Camping, Trilha & Outdoor',
    keywords: /\b(camping|acampar|barraca|trilha|lanterna|saco de dormir|fogareiro|canivete|isolante|rede de descanso|primeiros socorros)\b/,
  },
  {
    slug: 'home-office',
    label: 'Home Office & Produtividade',
    keywords: /\b(home office|escritorio|notebook|monitor|teclado|mouse|webcam|hub usb|luminaria|suporte|pulso|pes)\b/,
  },
  {
    slug: 'corrida-treino',
    label: 'Corrida & Academia',
    keywords: /\b(corrida|correr|academia|treino|crossfit|tenis|corda de pular|yoga|halter|caneleira|luva|squeeze|compressao|noturna|refletivo)\b/,
  },
  {
    slug: 'viagem-protecao',
    label: 'Viagem & Proteção',
    keywords: /\b(viagem|mala|bordo|mochila|necessaire|travesseiro|bagagem|cadeado|passaporte|capa de chuva|chuva|impermeavel|molhar)\b/,
  },
  {
    slug: 'energia-mobile',
    label: 'Energia & Acessórios Mobile',
    keywords: /\b(power bank|carregador|cabo usb|gan|qi2|magsafe|tripe|ring light|gimbal|celular|smartphone)\b/,
  },
  {
    slug: 'audio-podcast',
    label: 'Áudio, Música & Podcast',
    keywords: /\b(fone|headset|bluetooth|caixa de som|microfone|podcast|soundbar|gravador|conducao ossea)\b/,
  },
  {
    slug: 'pet-shop',
    label: 'Cuidados Pet',
    keywords: /\b(pet|cao|caes|cachorro|gato|gatos|coleira|guia|comedouro|bebedouro|arranhador|mordedor|tapete higienico|pelos)\b/,
  },
  {
    slug: 'iluminacao-noturna',
    label: 'Iluminação & Visibilidade',
    keywords: /\b(lanterna|escuro|enxergar|noturna|noturno|refletivo|led|lampada|fita led|luminaria|ring light)\b/,
  },
  {
    slug: 'bebidas-shakes',
    label: 'Bebidas & Shakes',
    keywords: /\b(vitamina|shake|liquidificador|garrafa|squeeze|copo termico)\b/,
  },
];

export function isGraphQuery(phrase: string): boolean {
  const norm = normalizeCatalogText([phrase]);
  return GRAPH_INTENT_PATTERN.test(norm);
}

export function extractProductEntities(sku: string, name: string, description: string): GraphEntitySpec[] {
  const text = normalizeCatalogText([sku, name, description]);
  const entities: GraphEntitySpec[] = [];
  const prefix = sku.split('-')[0]?.toUpperCase() || '';

  const categoryByPrefix: Record<string, { slug: string; label: string }> = {
    TEN: { slug: 'corrida-academia', label: 'Corrida & Academia' },
    FIT: { slug: 'corrida-academia', label: 'Corrida & Academia' },
    MOC: { slug: 'mochilas-viagem', label: 'Mochilas & Viagem' },
    VIA: { slug: 'mochilas-viagem', label: 'Mochilas & Viagem' },
    TEC: { slug: 'home-office', label: 'Home Office & Periféricos' },
    OFF: { slug: 'home-office', label: 'Home Office & Periféricos' },
    SUP: { slug: 'home-office', label: 'Home Office & Periféricos' },
    MOU: { slug: 'home-office', label: 'Home Office & Periféricos' },
    CAF: { slug: 'cafe-cozinha', label: 'Café & Cozinha' },
    COZ: { slug: 'cafe-cozinha', label: 'Café & Cozinha' },
    CAN: { slug: 'cafe-cozinha', label: 'Café & Cozinha' },
    GAR: { slug: 'cafe-cozinha', label: 'Café & Cozinha' },
    FON: { slug: 'audio-musica', label: 'Áudio & Música' },
    AUD: { slug: 'audio-musica', label: 'Áudio & Música' },
    VES: { slug: 'vestuario-esportivo', label: 'Vestuário Esportivo' },
    CAM: { slug: 'vestuario-esportivo', label: 'Vestuário Esportivo' },
    JAQ: { slug: 'vestuario-esportivo', label: 'Vestuário Esportivo' },
    REL: { slug: 'relogios-wearables', label: 'Relógios & Wearables' },
    POW: { slug: 'energia-mobile', label: 'Energia & Mobile' },
    ENE: { slug: 'energia-mobile', label: 'Energia & Mobile' },
    MOB: { slug: 'energia-mobile', label: 'Energia & Mobile' },
    ORG: { slug: 'energia-mobile', label: 'Energia & Mobile' },
    CAS: { slug: 'casa-iluminacao', label: 'Casa & Iluminação' },
    CMP: { slug: 'camping-outdoor', label: 'Camping & Outdoor' },
    PET: { slug: 'pet-shop', label: 'Pet Shop' },
    PAP: { slug: 'papelaria-organizacao', label: 'Papelaria & Organização' },
  };

  if (categoryByPrefix[prefix]) {
    entities.push({ kind: 'category', ...categoryByPrefix[prefix], weight: 1.0 });
  }

  for (const rule of USE_CASE_RULES) {
    if (rule.keywords.test(text)) {
      entities.push({ kind: 'use_case', slug: rule.slug, label: rule.label, weight: 1.2 });
    }
  }

  return entities;
}

export function matchQueryEntities(phrase: string): string[] {
  const norm = normalizeCatalogText([phrase]);
  const slugs: string[] = [];
  for (const rule of USE_CASE_RULES) {
    if (rule.keywords.test(norm)) {
      slugs.push(rule.slug);
    }
  }
  return slugs;
}

const graphCapabilityCache = new WeakMap<object, Promise<boolean>>();

function hasGraphTables(db: PrismaClient): Promise<boolean> {
  const cached = graphCapabilityCache.get(db);
  if (cached) return cached;
  const probe = db.$queryRaw<Array<{ ok: boolean }>>(Prisma.sql`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables WHERE table_name = 'CatalogEdge'
    ) AS ok
  `).then(rows => rows[0]?.ok === true).catch(() => false);
  graphCapabilityCache.set(db, probe);
  return probe;
}

export async function findGraphOfferScores(
  db: PrismaClient,
  phrase: string,
  limit = 20,
): Promise<Map<string, number>> {
  const scores = new Map<string, number>();
  const slugs = matchQueryEntities(phrase);
  if (slugs.length === 0) return scores;
  if (!(await hasGraphTables(db))) return scores;

  const rows = await db.$queryRaw<Array<{ offerId: string; totalWeight: number }>>(Prisma.sql`
    SELECT edge."sourceOfferId" AS "offerId", sum(edge.weight)::double precision AS "totalWeight"
    FROM "CatalogEdge" edge
    JOIN "CatalogEntity" ent ON ent.id = edge."targetEntityId"
    WHERE ent.slug IN (${Prisma.join(slugs)})
    GROUP BY edge."sourceOfferId"
    ORDER BY "totalWeight" DESC
    LIMIT ${limit}
  `);

  rows.forEach((row, index) => {
    scores.set(row.offerId, 1.0 / (60 + index + 1));
  });
  return scores;
}
