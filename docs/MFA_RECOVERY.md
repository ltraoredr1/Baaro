# Double protection : rendre l'accès à une personne

Cas : téléphone perdu et clé secrète perdue. Le compte n'est pas perdu.

1. Vérifier que c'est bien la personne (la rappeler sur le numéro du compte). Attention aux voleurs.
2. Supabase > SQL Editor, choisir UNE ligne selon le compte :

```sql
delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'personne@exemple.com');
delete from auth.mfa_factors where user_id = (select id from auth.users where phone = '22300000000'); -- sans le +
```

3. La personne se reconnecte comme avant.

## Serveur

La migration `20261218000000_require_second_key.sql` impose le code côté base ; `requireUser` l'impose sur l'API.
Non couverts : temps réel (Realtime) et Storage.

Si l'application ne marche plus après la migration, annuler dans le SQL Editor :

```sql
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';
```
