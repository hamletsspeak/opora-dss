// Match the message limit in the chat API. Keep the whole draft editable.
export const promptLimit = 8000;

export function isPromptTooLong(text: string) {
  return text.length > promptLimit;
}
