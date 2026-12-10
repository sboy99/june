import {
  type Config,
  type Env,
  loadEmbedConfig,
  loadGatewayResilienceConfig,
  loadLlmConfig,
  MODEL_SCOPE,
  readEmbedApiKey,
  type SecretStore,
} from "@june/config";
import type {
  EmbeddingVersion,
  IAuditLog,
  IClock,
  IEmbedder,
  ILogger,
  IMetrics,
  IModelGateway,
  ITracer,
} from "@june/core";
import {
  FakeEmbedder,
  FakeModelGateway,
  ModelGateway,
  OpenAiCompatEmbedder,
  OpenAiCompatProvider,
  ThrottledFetch,
} from "@june/gateway";

/** What the fake gateway says to every request. */
export const FAKE_MODEL_REPLY = "Offline mode: this is a canned reply from the fake model.";
/** The model name the fake gateway reports; offline mode budgets against its window. */
export const FAKE_MODEL_NAME = "fake";
const FAKE_USAGE = { inputTokens: 1, outputTokens: 1 };
/** The Embedding version offline mode embeds with (`FakeEmbedder` serves any dimension). */
export const FAKE_EMBEDDING_VERSION: EmbeddingVersion = { model: "fake-embed", dim: 32 };

export interface ModelsDeps {
  readonly config: Config;
  readonly env: Env;
  readonly secrets: SecretStore;
  readonly tracer: ITracer;
  readonly clock: IClock;
  readonly audit: IAuditLog;
  readonly logger?: ILogger;
  readonly metrics?: IMetrics;
}

export interface Models {
  readonly gateway: IModelGateway;
  readonly embedder: IEmbedder;
  /** The wanted Embedding version. */
  readonly embedVersion: EmbeddingVersion;
}

/**
 * The model gateway and embedder both composition roots share. With `JUNE_FAKE_MODEL=1` they are
 * the scripted fakes, so the whole app runs offline; otherwise they are built from the environment.
 */
export function createModels({
  config,
  env,
  secrets,
  tracer,
  clock,
  audit,
  logger,
  metrics,
}: ModelsDeps): Models {
  if (config.fakeModel) {
    return {
      gateway: new FakeModelGateway([
        { type: "delta", text: FAKE_MODEL_REPLY },
        { type: "usage", usage: FAKE_USAGE, model: FAKE_MODEL_NAME },
      ]),
      embedder: new FakeEmbedder(),
      embedVersion: FAKE_EMBEDDING_VERSION,
    };
  }
  const llm = loadLlmConfig(env);
  const embed = loadEmbedConfig(env);
  // One limiter for chat and embeddings: they share the provider's requests-per-minute cap.
  const throttle = llm.rateLimitPerMin
    ? { fetch: new ThrottledFetch({ perMinute: llm.rateLimitPerMin }).fetch }
    : {};
  const gateway = new ModelGateway(
    new OpenAiCompatProvider({
      baseUrl: llm.baseUrl,
      apiKey: secrets.get("JUNE_LLM_API_KEY", MODEL_SCOPE),
      ...throttle,
    }),
    { main: llm.mainModel, small: llm.smallModel },
    tracer,
    clock,
    {
      fallbackModel: llm.fallbackModel,
      timeoutMs: llm.timeoutMs,
      audit,
      ...loadGatewayResilienceConfig(env),
      ...(logger ? { logger } : {}),
      ...(metrics ? { metrics } : {}),
    },
  );
  const embedder = new OpenAiCompatEmbedder({
    baseUrl: embed.baseUrl,
    apiKey: readEmbedApiKey(secrets, env),
    timeoutMs: embed.timeoutMs,
    type: embed.type,
    tracer,
    ...throttle,
  });
  return { gateway, embedder, embedVersion: embed.version };
}
