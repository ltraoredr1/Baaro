# BAARO — Checklist avant mise en production

Les migrations SQL sont volontairement hors des contrôles automatisés. Une modification de code ou un push sur `main` ne signifie pas que la base Supabase de production a été migrée ni que l’application a été déployée.

## Avant chaque déploiement

- [ ] Vérifier que `UPSTASH_REDIS_REST_URL` et `UPSTASH_REDIS_REST_TOKEN` sont configurés côté serveur. Vérifier que la limitation de débit échoue de manière fermée (réponse 503) si Upstash est indisponible.
- [ ] Garder la clé Supabase `service_role` côté serveur uniquement. Les variables `VITE_*` ne contiennent que des valeurs publiques ; aucune clé privée, aucun mot de passe, ni aucun jeton serveur n’est inclus dans le dépôt ou les bundles.
- [ ] Vérifier les en-têtes CSP sur l’origine de production et confirmer que seules les origines nécessaires sont autorisées.
- [ ] Vérifier que RLS est activé pour les nouvelles tables et que les politiques sont cohérentes avec les règles d’accès attendues. Un utilisateur non membre ne doit pas lire les tâches ni les événements d’un espace privé.
- [ ] Examiner les migrations SQL séparément du code applicatif, puis les appliquer dans l’ordre sur l’environnement prévu. Pour les durées d’événements du feed, appliquer `20261223000100_feed_event_durations.sql`; sinon les événements sont enregistrés sans leur durée. Pour Espaces BAARO, appliquer `20261223000000_baaro_space_events_tasks_hardening.sql` avant de déployer l’interface qui lit `community_space_tasks` ou `community_events.group_id`.
- [ ] Vérifier avec deux comptes de test qu’un membre peut lire les événements et tâches de son espace, qu’un non-membre ne peut pas les lire, et que seul un responsable peut publier un événement. Vérifier qu’un membre peut créer et faire avancer une tâche.
- [ ] Vérifier la création d’un espace, l’accès par invitation, le chat existant, la navigation mobile, puis la création d’un événement et d’une tâche sur Android.
- [ ] Exécuter `npm run ci` dans la CI de livraison et examiner les erreurs avant publication. Cette vérification n’a pas été exécutée pendant la préparation du patch.
- [ ] Finaliser et relire les pages légales, les règles de conservation/suppression des données et la procédure de réponse aux incidents.

## Contrôle Android avant publication

Sur un appareil connecté, puis avec un second compte, vérifier la création et l’adhésion à un espace, l’invitation, un message dans `general`, la création d’un événement par un responsable, la consultation par un membre, et la création puis le changement d’état d’une tâche. Répéter la lecture des données avec un compte qui n’est pas membre et confirmer que l’accès est refusé. Tester aussi le retour arrière et les vues sur petit écran.

## État de cette préparation

Le dépôt comprend l’interface Événements/Tâches et une migration SQL idempotente avec règles RLS. La migration n’a pas été appliquée à une base Supabase réelle, aucun essai Android n’a été réalisé, aucun audit d’en-têtes sur l’hôte en production n’a été effectué, et aucun déploiement n’a été lancé. Ces étapes doivent être terminées avant de considérer la fonction prête pour la production.
