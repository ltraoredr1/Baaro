// Ouvrir une discussion avec un membre depuis n'importe quel écran.
export const OPEN_CHAT_EVENT = "baaro:open-chat";
export const OPEN_CHAT_KEY = "baaro:open_chat_with";

export function openChatWithUser(userId) {
  if (!userId) return;
  try {
    sessionStorage.setItem(OPEN_CHAT_KEY, userId);
  } catch {
    /* stockage indisponible */
  }
  window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail: { userId } }));
}
