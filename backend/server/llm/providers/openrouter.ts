import { z } from 'zod';
import { requestJson } from '../http.js';
import { OpenAiCompatibleProvider } from './openaiCompatible.js';

const textModalities = z.array(z.string()).refine(types => types.includes('text'));
const comparisonModel = z.object({
  id: z.enum([
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'z-ai/glm-5.3:free',
    'nvidia/nemotron-3.5-super-vl:free',
  ]),
  architecture: z.object({ input_modalities: textModalities, output_modalities: textModalities }),
  supported_parameters: z.array(z.string()).refine(params => params.includes('response_format')),
  pricing: z.object({ prompt: z.literal('0'), completion: z.literal('0'), request: z.literal('0').optional() }),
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

  freeModels() {
    if (!this.catalog || Date.now() >= this.expires) {
      this.expires = Date.now() + 10 * 60_000;
      this.catalog = requestJson({
        provider: this.info.id, url: `${this.cfg.baseUrl}/models`, method: 'GET',
        timeoutMs: 4000, fetchImpl: this.cfg.fetchImpl,
      }).then(({ json }) => {
        const { data } = z.object({ data: z.array(z.unknown()) }).parse(json);
        return data.flatMap(item => {
          const model = comparisonModel.safeParse(item);
          return model.success ? [model.data.id] : [];
        }).sort();
      }).catch(() => {
        this.expires = Date.now() + 30_000;
        return [];
      });
    }
    return this.catalog;
  }

  async forModel(model?: string) {
    const available = await this.freeModels();
    // Older clients send only the provider. Keep them within the comparison shortlist.
    model ??= available[0];
    if (!model || !available.includes(model)) return;
    return new OpenAiCompatibleProvider({ ...this.cfg, model });
  }
}
