# Double protection : rendre l'accès à une personne

Cas : téléphone perdu et clé secrète perdue. Le compte n'est pas perdu.

1. Vérifier que c'est bien la personne (la rappeler sur le numéro du compte). Attention aux voleurs.
2. Supabase > SQL Editor, choisir UNE ligne selon le compte :

```sql
delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'personne@exemple.com');
delete from auth.mfa_factors where user_id = (select id from auth.users where phone = '22300000000'); -- sans le +
```

3. La personne se reconnecte comme avant.

Limite : la protection est vérifiée par l'application, pas encore par le serveur (RLS / API).
