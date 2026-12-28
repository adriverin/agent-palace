// Prompts that were begun and not sent, by the key of the agent. They last as long as the page.
const drafts = new Map<string, string>();
export const draftOf = (key: string): string => drafts.get(key) ?? '';
/** Also for a prompt that was begun elsewhere. */
export const setDraft = (key: string, text: string) => void (text ? drafts.set(key, text) : drafts.delete(key));
/** A card has become an agent. */
export function moveDraft(from: string, to: string) {
  const text = draftOf(from);
  drafts.delete(from);
  if (text) drafts.set(to, text);
}
