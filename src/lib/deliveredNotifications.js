/**
 * Retire de la barre Android les notifications déjà lues : c'est elles qui
 * laissent le point ou le chiffre sur l'icône de BAARO.
 */
import { Capacitor } from "@capacitor/core";

export async function removeDelivered(shouldRemove) {
  if (Capacitor.getPlatform() !== "android") return;
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    const { notifications } = await PushNotifications.getDeliveredNotifications();
    // Seulement les notifications reçues par push (id 0 + étiquette) :
    // la sonnerie et l'appel en cours ne sont jamais touchés.
    const read = (notifications || []).filter(
      (n) => Number(n.id) === 0 && n.tag && shouldRemove(String(n.tag))
    );
    if (read.length) await PushNotifications.removeDeliveredNotifications({ notifications: read });
  } catch (error) {
    console.warn("[notifications] nettoyage :", error?.message || error);
  }
}

export const isChatTag = (tag) => /^(message|missed_call)-/.test(tag);
