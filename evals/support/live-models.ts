import {
  DEFAULT_SECRET_SCOPES,
  loadEmbedConfig,
  loadLlmConfig,
  MODEL_SCOPE,
  readEmbedApiKey,
  SecretStore,
} from "@june/config";
import type { EmbeddingVersion, IEmbedder, IModelGateway } from "@june/core";
import { ModelGateway, OpenAiCompatEmbedder, OpenAiCompatProvider } from "@june/gateway";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SystemClock } from "@june/platform";

const clock = new SystemClock();

/** The real embedder and its Embedding version from `JUNE_EMBED_*`, for live Evals. */
export function liveEmbedder(env: NodeJS.ProcessEnv = process.env): {
  embedder: IEmbedder;
  version: EmbeddingVersion;
} {
  const embed = loadEmbedConfig(env);
  const secrets = new SecretStore(env, { ...DEFAULT_SECRET_SCOPES });
  const embedder = new OpenAiCompatEmbedder({
    baseUrl: embed.baseUrl,
    apiKey: readEmbedApiKey(secrets),
    timeoutMs: embed.timeoutMs,
    type: embed.type,
    tracer: new Tracer(new InMemorySpanExporter(), clock),
  });
  return { embedder, version: embed.version };
}

/** The real model gateway (its `small` Tier is `JUNE_LLM_MODEL_SMALL`) from `JUNE_LLM_*`, for live Evals. */
export function liveGateway(env: NodeJS.ProcessEnv = process.env): IModelGateway {
  const llm = loadLlmConfig(env);
  const secrets = new SecretStore(env, { ...DEFAULT_SECRET_SCOPES });
  return new ModelGateway(
    new OpenAiCompatProvider({
      baseUrl: llm.baseUrl,
      apiKey: secrets.get("JUNE_LLM_API_KEY", MODEL_SCOPE),
    }),
    { main: llm.mainModel, small: llm.smallModel },
    new Tracer(new InMemorySpanExporter(), clock),
    clock,
    { fallbackModel: llm.fallbackModel, timeoutMs: llm.timeoutMs },
  );
}
