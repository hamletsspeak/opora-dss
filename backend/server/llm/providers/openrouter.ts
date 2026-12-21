import { z } from 'zod';
import { requestJson } from '../http.js';
import { OpenAiCompatibleProvider } from './openaiCompatible.js';

const textModalities = z.array(z.string()).refine(types => types.includes('text'));
const priceCaps = new Map<string, readonly [input: number, output: number]>([
  ['google/gemma-4-31b-it:free', [0, 0]],
  ['google/gemma-4-26b-a4b-it:free', [0, 0]],
  ['z-ai/glm-5.3:free', [0, 0]],
  ['nvidia/nemotron-3.5-super-vl:free', [0, 0]],
  ['qwen/qwen4-35b-a3b', [0.02, 0.15]],
  ['z-ai/glm-5.3-flash', [0.042, 0.184]],
]);

const tokenPrice = z.string().regex(/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i).transform(Number);
const comparisonModel = z.object({
  id: z.string(),
  architecture: z.object({ input_modalities: textModalities, output_modalities: textModalities }),
  supported_parameters: z.array(z.string()).refine(params => params.includes('response_format')),
  pricing: z.object({ prompt: tokenPrice, completion: tokenPrice, request: z.literal('0').optional() }),
});

export class OpenRouterFree extends OpenAiCompatibleProvider {
  private catalog?: Promise<string[]>;
  private expires = 0;

  constructor(apiKey: string | undefined, timeoutMs: number, fetchImpl?: typeof fetch) {
    super({
      id: 'openrouter', kind: 'openrouter', title: 'OpenRouter Free',
      baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/free',
      apiKey, requireKey: true, local: false, timeoutMs, fetchImpl,
      pricing: { input_per_1m: 0, output_per_1m: 0, currency: 'USD' },
    });
  }

  comparisonModels() {
    if (!this.catalog || Date.now() >= this.expires) {
      this.expires = Date.now() + 10 * 60_000;
      this.catalog = requestJson({
        provider: this.info.id, url: `${this.cfg.baseUrl}/models`, method: 'GET',
        timeoutMs: 4000, fetchImpl: this.cfg.fetchImpl,
      }).then(({ json }) => {
        const { data } = z.object({ data: z.array(z.unknown()) }).parse(json);
        return data.flatMap(item => {
          const model = comparisonModel.safeParse(item);
          if (!model.success) return [];
          const { id, pricing } = model.data;
          const cap = priceCaps.get(id);
          if (!cap || pricing.prompt > cap[0] / 1e6 || pricing.completion > cap[1] / 1e6) return [];
          return [id];
        }).sort();
      }).catch(() => {
        this.expires = Date.now() + 30_000;
        return [];
      });
    }
    return this.catalog;
  }

  async forModel(model?: string) {
    const available = await this.comparisonModels();
    // Older clients send only the provider; never select a paid model implicitly.
    model ??= available.find(id => id.endsWith(':free'));
    if (!model || !available.includes(model)) return;
    const [input_per_1m, output_per_1m] = priceCaps.get(model)!;
    return new OpenAiCompatibleProvider({
      ...this.cfg, model, pricing: { input_per_1m, output_per_1m, currency: 'USD' },
    });
  }
}
