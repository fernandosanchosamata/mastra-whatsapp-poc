import { PgVector } from '@mastra/pg';
import type { AppConfig } from './config';
import { getPgConnectionParams } from './db';

/**
 * Embeddings + PgVector (pgvector) para conocimiento autorizado por tenant.
 * Modelo elegido: openai/text-embedding-3-small (1536 dims) cuando el usuario
 * aporte EMBEDDINGS_API_KEY/OPENAI_API_KEY. El filtro de tenant es obligatorio
 * en la consulta y se vuelve a validar en el resultado.
 */

export interface KnowledgeHit {
  id: string;
  score: number;
  tenantId: string;
  slug: string;
  title: string;
  content: string;
}

export class EmbeddingsUnavailableError extends Error {
  constructor() {
    super('Embeddings no configurados (falta EMBEDDINGS_API_KEY/OPENAI_API_KEY)');
  }
}

export async function embedText(config: AppConfig, text: string): Promise<number[]> {
  if (!config.embeddings.enabled || !config.embeddings.apiKey) throw new EmbeddingsUnavailableError();
  const response = await fetch(`${config.embeddings.baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.embeddings.apiKey}`,
    },
    body: JSON.stringify({
      model: config.embeddings.model,
      input: text,
      dimensions: config.embeddings.dimensions,
    }),
  });
  if (!response.ok) {
    throw new Error(`Error de embeddings HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { data?: Array<{ embedding?: number[] }> };
  const embedding = payload.data?.[0]?.embedding;
  if (!Array.isArray(embedding) || embedding.length !== config.embeddings.dimensions) {
    throw new Error('Respuesta de embeddings inválida o dimensión inesperada');
  }
  return embedding;
}

export class TenantVectorStore {
  private vector: PgVector | null = null;
  private indexReady: Promise<void> | null = null;
  readonly indexName = 'smoke_knowledge_vectors';

  constructor(private readonly config: AppConfig) {}

  private getVector(): PgVector {
    if (!this.vector) {
      const params = getPgConnectionParams(this.config);
      this.vector = new PgVector({
        id: 'cloudrun-smoke-vector',
        host: params.host,
        port: params.port,
        database: params.database,
        user: params.user,
        password: params.password,
        ssl: params.ssl,
        max: this.config.database.vectorPoolMax,
      });
    }
    return this.vector;
  }

  async ensureIndex(): Promise<void> {
    if (!this.indexReady) {
      this.indexReady = this.getVector()
        .createIndex({
          indexName: this.indexName,
          dimension: this.config.embeddings.dimensions,
          metric: 'cosine',
        })
        .catch((error) => {
          this.indexReady = null;
          throw error;
        });
    }
    await this.indexReady;
  }

  async upsertDocument(input: {
    tenantId: string;
    slug: string;
    title: string;
    content: string;
  }): Promise<void> {
    const embedding = await embedText(this.config, `${input.title}\n${input.content}`);
    await this.ensureIndex();
    await this.getVector().upsert({
      indexName: this.indexName,
      ids: [`${input.tenantId}:${input.slug}`],
      vectors: [embedding],
      metadata: [
        {
          tenantId: input.tenantId,
          slug: input.slug,
          title: input.title,
          content: input.content,
        },
      ],
    });
  }

  /** Búsqueda semántica con filtro obligatorio por tenant + verificación post-filtro. */
  async search(tenantId: string, query: string, topK = 3): Promise<KnowledgeHit[]> {
    const embedding = await embedText(this.config, query);
    await this.ensureIndex();
    const results = await this.getVector().query({
      indexName: this.indexName,
      queryVector: embedding,
      topK,
      filter: { tenantId },
      includeVector: false,
    });
    return results
      .map((result) => ({
        id: String(result.id),
        score: Number(result.score ?? 0),
        tenantId: String((result.metadata as Record<string, unknown>)?.tenantId ?? ''),
        slug: String((result.metadata as Record<string, unknown>)?.slug ?? ''),
        title: String((result.metadata as Record<string, unknown>)?.title ?? ''),
        content: String((result.metadata as Record<string, unknown>)?.content ?? ''),
      }))
      // Defensa en profundidad: jamás devolver un hit de otro tenant.
      .filter((hit) => hit.tenantId === tenantId);
  }

  async disconnect(): Promise<void> {
    if (this.vector) await this.vector.disconnect();
  }
}
