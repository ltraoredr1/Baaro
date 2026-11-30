# BAARO — Future Product Direction

BAARO ne cherche pas à gagner en copiant un réseau social existant. Sa différenciation doit venir de la combinaison de systèmes qui sont généralement séparés.

## 1. Intent-first social
L'utilisateur exprime un objectif (apprendre, vendre, créer, trouver une personne, organiser un projet). BAARO compose un parcours à partir de recherche, communautés, contenus, messagerie, IA et commerce.

## 2. Personal AI, user-controlled
L'IA peut personnaliser les recommandations et mémoriser des éléments uniquement si l'utilisateur l'autorise. Les mémoires sont scoped, expirables et supprimables.

## 3. Trust Graph
La réputation est calculée à partir d'événements vérifiables et explicables. Aucun score unique ne doit décider seul de la visibilité, de l'accès ou de la valeur d'une personne.

## 4. BAARO Spaces
Un espace peut réunir chat, appels, médias, événements, tâches, documents, apprentissage et commerce autour d'un objectif commun.

### Première étape
Les groupes existants servent de base aux Espaces BAARO : ils conservent le chat, les canaux, les invitations et les rôles. La prochaine tranche ajoute les événements (création par les responsables) et les tâches partagées (création et suivi par les membres), avec une migration RLS dédiée. Documents, apprentissage, commerce intégré, rappels et inscriptions aux événements restent à concevoir. Ne déployer l'interface événements/tâches qu'après application de `supabase/migrations/20261130100000_baaro_space_events_tasks.sql` sur l'environnement concerné.

## 5. Universal Discovery
Une recherche commune traverse personnes, posts, vidéos, stories, débats, groupes, entreprises et produits avec des résultats adaptés au contexte.

## 6. Creator OS
La chaîne complète devient native : idée → montage IA → traduction/doublage → publication → audience → communauté → monétisation.

## 7. Data Vault
Identité, médias, métadonnées, paiements et mémoire IA restent séparés. Les médias passent par R2/worker et les fonctions lourdes restent hors Vercel.

## 8. Local + global
Le produit doit être excellent avec une connexion faible, tout en restant international : cache local, synchronisation différée, compression et reprise des uploads.

## 9. Interopérabilité
Les profils, contenus et données utiles doivent pouvoir être exportés. L'innovation ne doit pas devenir un verrouillage propriétaire.

## 10. Sécurité
E2E pour les conversations, RLS, rate limiting, anti-abus, journaux minimisés, clés séparées et workers isolés.

> L'objectif « sans concurrent » doit être compris comme une ambition de différenciation, pas comme une garantie commerciale. La vraie avance viendra de l'exécution, de la qualité des modèles, des effets réseau et de la confiance des utilisateurs.
