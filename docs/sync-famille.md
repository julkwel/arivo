# Synchro famille (multi-téléphones) — spec technique

Statut : décisions validées (§9), en cours de développement par étapes (§8). Serveur : notre VPS (evolueoo.com), pas Supabase.
Chiffrement de bout en bout par défaut : le serveur ne voit que du chiffré.

## 1. Objectif et principes

- Plusieurs téléphones d'une même famille (Android et PWA iPhone) partagent les mêmes comptes, opérations, récurrents, prêts, crédits et objectifs.
- **Offline-first** : chaque téléphone garde sa base SQLite complète et reste utilisable sans réseau. La synchro est un échange de modifications en arrière-plan, jamais un prérequis pour saisir.
- Le serveur est un **relais chiffré** : il stocke et redistribue des blobs opaques, ne connaît ni les montants, ni les noms, ni les tables.
- Convergence garantie : deux téléphones qui ont vu les mêmes modifications ont la même base (règle de conflit déterministe).
- V1 : une famille = un seul registre partagé, tout le monde voit tout. Pas de droits par membre.

## 2. Inventaire des tables locales (schéma v11)

| Table | Clé actuelle | Références | Synchro |
|---|---|---|---|
| accounts | id INTEGER AUTOINCREMENT | — | oui |
| transactions | id INTEGER | account_id (RESTRICT), to_account_id (RESTRICT), recurring_id (SET NULL), invoice_id (SET NULL) | oui |
| recurrings | id INTEGER | account_id, to_account_id (SET NULL) | oui |
| occurrence_records | id INTEGER, UNIQUE (recurring_id, due_date) | recurring_id (CASCADE), transaction_id (CASCADE) | oui (conflit spécial, §3.3) |
| loans | id INTEGER | — | oui |
| loan_repayments | id INTEGER | loan_id (CASCADE) | oui |
| goals | id INTEGER | account_id (SET NULL) | oui |
| goal_contributions | id INTEGER | goal_id (CASCADE) | oui |
| credits | id INTEGER | recurring_id (SET NULL) | oui |
| invoices | id INTEGER (image JPEG en data URI, jusqu'à quelques centaines de Ko) | — | oui, étape tardive et plafonnée (§4.4) |
| settings | key TEXT | — | partiel : seulement `currency`, `ratesSource`, `excludeSavings`, `reserveGoals`, `lowBudgetThreshold`. Restent locaux : `pinHash`, `pinSalt`, `biometrics`, `theme`, `language`, `notifications`, `onboarded` |
| exchange_rates, exchange_meta, bank_rates, bank_rates_meta, rate_days, rate_history, bank_rate_days, bank_rate_history | clés naturelles | — | **non** : données publiques, chaque téléphone les télécharge |

Bonne nouvelle : les soldes sont calculés (`src/domain/balances.ts` : `initialBalance` + opérations), aucun compteur dénormalisé à fusionner.

### 2.1 Ids : faut-il passer en UUID ?

Les ids `INTEGER AUTOINCREMENT` entrent en collision dès que deux téléphones créent hors ligne (les deux créent l'opération n° 412).

- **Option A : PK en UUID partout.** Il faudrait reconstruire les 10 tables (SQLite ne change pas une PK), toutes les FK, `Number(id)` dans les routes expo-router, les types `id: number`, la sauvegarde JSON et ses tests. Gros risque de régression, gain nul pour l'utilisateur.
- **Option B, recommandée : garder l'id entier local et ajouter un `uid TEXT` global.** L'id entier reste privé à chaque téléphone. Sur le réseau, on n'échange que des `uid`, FK comprises (`account_uid`, `recurring_uid`…). À l'application d'une modification distante, le moteur traduit uid ↔ id local.

**Migration v12 (option B) :**
- `ALTER TABLE <t> ADD COLUMN uid TEXT` sur les 10 tables synchronisées.
- `UPDATE <t> SET uid = <uuid aléatoire>` : SQLite n'a pas de fonction uuid. On utilise `lower(hex(randomblob(16)))`, formaté en UUID v4 par une expression `substr`, ou le moteur remplit ces valeurs en JS juste après la migration.
- `CREATE UNIQUE INDEX <t>_uid ON <t>(uid)`. Un ADD COLUMN ne peut pas porter UNIQUE ni NOT NULL : c'est l'index unique qui garantit l'unicité.
- Trigger `AFTER INSERT … WHEN NEW.uid IS NULL` qui remplit l'uid. Le code d'insertion actuel du repository reste inchangé.
- Tables techniques (§2.2).
- La sauvegarde JSON passe en v11 avec les `uid` ; un fichier v10 reçoit des uid neufs à la restauration.

### 2.2 Tables techniques (locales, jamais synchronisées)

```
sync_state   (id=1, enabled, applying, family_id, device_id, server_url, server_epoch, cursor INTEGER, node TEXT, hlc TEXT)
sync_rows    (tbl TEXT, uid TEXT, hlc TEXT, dirty INTEGER, deleted INTEGER, PRIMARY KEY (tbl, uid))
```

- Les triggers `AFTER INSERT/UPDATE/DELETE` de chaque table synchronisée avancent le HLC du téléphone en SQL (`node` = suffixe aléatoire du téléphone) et font un upsert dans `sync_rows` (`dirty = 1`, `hlc` = ce HLC, `deleted = 1` pour un DELETE), **seulement quand `enabled = 1` et `applying = 0`** : rien n'est noté hors famille, et l'application d'une modification distante ne repart pas vers le serveur. À l'entrée dans une famille, le moteur marque toutes les lignes existantes.
- Les cascades SQLite (`ON DELETE CASCADE` des remboursements, contributions, records) déclenchent aussi les triggers DELETE des tables filles : à vérifier par un test dès l'étape 1.
- Avantage : aucune fonction du repository ne change ; la synchro observe la base.

### 2.3 Suppressions (tombstones)

- Une suppression reste une ligne `sync_rows(deleted = 1)` locale, puis un enregistrement `deleted` côté serveur (blob chiffré minimal).
- Durée de conservation : indéfinie en V1 (quelques octets par ligne). Purge possible plus tard, quand tous les appareils actifs ont dépassé le curseur, en mémorisant `last_cursor` par appareil sur le serveur.
- **Effacer / restaurer.** `eraseAllData` et `restoreBackup` font un `DELETE FROM` de toutes les tables : en synchro, cela effacerait toute la famille.
  - « Effacer mes données » doit d'abord quitter la famille (désactiver la synchro), puis effacer en local seulement (`applying = 1` pendant l'effacement).
  - Restaurer une sauvegarde dans une famille demande un choix explicite : « remplacer pour toute la famille » ou « restaurer ici seulement ».

## 3. Règle de conflit

### 3.1 Horloge : HLC, pas l'heure du téléphone

Les téléphones ont souvent une heure fausse. On utilise une **horloge logique hybride** (HLC) :
- format `<ms depuis epoch, 13 chiffres>-<compteur, 4 chiffres>-<device_id court>`, donc comparable comme une chaîne ;
- à chaque modification locale : `hlc = max(maintenant, dernier hlc vu) + compteur` ;
- à chaque modification reçue : on avance `sync_state.hlc` au-delà de son hlc.

Un téléphone en retard d'une heure ne « perd » donc pas toutes ses modifications.

### 3.2 Dernière modification gagne, par enregistrement (recommandé en V1)

- Chaque version d'enregistrement porte son hlc ; la plus grande gagne entière.
- **Par champ** : on garderait un hlc par colonne, pour fusionner « A change le montant, B change la note ». C'est plus juste, mais :
  - les métadonnées triplent ;
  - le serveur, aveugle, ne peut pas aider ;
  - les vrais conflits concurrents sont rares dans une famille (on modifie rarement la même opération au même moment).
- Proposition : par enregistrement en V1. Le format du blob garde un champ `v` (version du format) pour passer au par-champ plus tard sans casser.

### 3.3 Cas particuliers

1. **Suppression contre modification concurrente** : le hlc le plus grand gagne, comme pour le reste.
   - Si la suppression gagne alors qu'un enfant vivant référence la ligne (une opération sur un compte supprimé ailleurs), on **ressuscite le parent** : la contrainte RESTRICT et la cohérence des soldes l'exigent. L'utilisateur voit le compte revenir plutôt qu'une opération orpheline.
2. **Double paiement d'un récurrent** : deux téléphones paient la même échéance hors ligne, ce qui viole `UNIQUE (recurring_id, due_date)`.
   - Le record au plus petit (hlc, uid) gagne.
   - Le record perdant et son opération sont supprimés (tombstones).
   - Un bandeau prévient : « Le loyer de décembre avait déjà été payé sur un autre téléphone ».
   - Risque : les deux paiements étaient réels. Le bandeau propose alors « Garder quand même », qui recrée une opération sans lien au récurrent.
3. **FK pas encore arrivée** (l'enfant arrive avant le parent dans un lot) : le lot est appliqué en transaction avec `PRAGMA defer_foreign_keys = ON`, dans l'ordre topologique des tables, puis `PRAGMA foreign_key_check`. Une ligne dont la FK manque encore est mise en attente localement et réessayée au pull suivant.
4. **Schéma plus récent ailleurs** : chaque blob porte `schema` (version de migration).
   - Un téléphone plus ancien qui reçoit un `schema` supérieur suspend l'application et affiche « Mettez à jour Arivo pour synchroniser ».
   - Il continue de pousser ses propres modifications.

## 4. Format sur le réseau

### 4.1 Enregistrement clair, avant chiffrement

```json
{ "v": 1, "schema": 12, "t": "transactions", "uid": "…", "hlc": "…", "deleted": false,
  "row": { "type": "expense", "amount": 15000, "account_uid": "…", "recurring_uid": null, "invoice_uid": null, … } }
```

`row` reprend les champs du domaine (ceux de la sauvegarde JSON), avec les FK en uid. La validation réutilise celle de `validateBackup`, découpée par table.

### 4.2 Ce que voit le serveur

```
kid       = HMAC-SHA256(K_mac, t + ":" + uid)    -- identifiant opaque et stable de l'enregistrement, en base64url
hlc       = en clair                              -- permet au serveur de garder la version la plus récente
blob      = XChaCha20-Poly1305(K_enc, nonce aléatoire de 24 octets, JSON ci-dessus, AAD = family_id | kid | hlc)
```

- **Fuite assumée** : le nombre d'enregistrements, leur taille approximative et les heures de modification.
- **Non visibles** : la table, les montants et les textes.

### 4.3 Taille

- Plafond de 64 Ko par blob, hors factures.
- Lots de 200 enregistrements par requête.

### 4.4 Factures (images)

- Elles sont synchronisées en dernier, dans des blobs séparés plafonnés à 1 Mo. Le JPEG est déjà réduit à la capture.
- Option dans les réglages : « Synchroniser les photos de factures » (désactivée par défaut, à cause des données mobiles).

## 5. Serveur sur le VPS

### 5.1 Domaine et hébergement

- Domaine stable **`sync.evolueoo.com`** (en ligne depuis le 15/12/2026 ; certificat Let's Encrypt renouvelé par `certbot.timer`).
- Installation et mise à jour : `server/sync/deploy/install.sh` (copie le code par scp, pas de git pull ; idempotent).
- **Nouveau** vhost Apache (`sync.evolueoo.com.conf` + `-le-ssl.conf` via certbot), en reverse proxy vers `127.0.0.1:8790`.
  - Aucun vhost existant n'est modifié.
  - `apache2ctl configtest` avant tout reload.
- Service :
  - Python 3, bibliothèque standard seulement (`http.server` + `sqlite3`), comme `server/download-counter.py` : rien à installer sur le VPS ;
  - unité systemd `arivo-sync.service` (durcie), utilisateur système `arivo-sync`, code dans `/opt/arivo-sync/` ;
  - stockage dans un fichier SQLite (WAL) : `/var/lib/arivo-sync/sync.db`.
  - Logs : `journalctl -u arivo-sync`.
- Code : `server/sync/arivo_sync.py`. Tests : `python3 -m unittest discover -s server/sync`.
- Écoute sur `127.0.0.1:8790` par défaut.
- Variables d'environnement :
  - `ARIVO_SYNC_ORIGINS` : origines CORS autorisées, pour la PWA (par défaut `https://arivo.evolueoo.com`) ;
  - `ARIVO_SYNC_TRUST_PROXY=1` : prend l'IP du client dans `X-Forwarded-For` derrière Apache.
- Charge : quelques familles, quelques Mo chacune ; le VPS a 63 Go libres et 7,7 Go de RAM.

### 5.2 Schéma serveur

```sql
meta     (key TEXT PRIMARY KEY, value TEXT)            -- server_epoch : uuid tiré à la création de la base
families (id TEXT PRIMARY KEY, auth_hash TEXT NOT NULL, next_seq INTEGER NOT NULL DEFAULT 1,
          bytes INTEGER NOT NULL DEFAULT 0, created_at TEXT)    -- bytes : pour le quota
devices  (id TEXT PRIMARY KEY, family_id TEXT NOT NULL, token_hash TEXT NOT NULL, label_enc BLOB,
          created_at TEXT, last_seen TEXT, revoked INTEGER NOT NULL DEFAULT 0)
invites  (token_hash TEXT PRIMARY KEY, family_id TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0)
records  (family_id TEXT NOT NULL, kid TEXT NOT NULL, seq INTEGER NOT NULL, hlc TEXT NOT NULL, blob BLOB NOT NULL,
          device_id TEXT, PRIMARY KEY (family_id, kid))
CREATE INDEX records_seq ON records(family_id, seq);
```

`records` ne garde que la dernière version de chaque enregistrement (compaction naturelle) ; `seq` est le curseur monotone de la famille.

### 5.3 API (JSON, HTTPS, `Authorization: Bearer <device_token>`)

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/v1/families` | Crée une famille : `{family_id, auth_key}` → `{device_id, device_token, server_epoch}`. Ré-appelable avec la même `auth_key` si le serveur a été vidé (§7). |
| POST | `/v1/families/{id}/invites` | Un appareil membre crée une invitation : jeton à usage unique, valable 10 min. |
| POST | `/v1/join` | `{invite}` ou `{family_id, auth_key}` (récupération) → `{device_id, device_token}` |
| POST | `/v1/push` | `{records: [{kid, hlc, blob}]}`. Upsert seulement si `hlc` > hlc stocké. Sinon l'enregistrement est ignoré et renvoyé dans `stale` ; le client le corrigera au pull. Chaque écriture prend `seq = next_seq++`. Retourne `{accepted, stale, server_epoch}`. |
| GET | `/v1/pull?after=<cursor>&limit=500` | `{records: [{kid, seq, hlc, blob}], next: <cursor>, more: bool, server_epoch}` |
| GET | `/v1/devices` · DELETE `/v1/devices/{id}` | Liste et révocation d'un appareil (téléphone perdu). |

**Auth :**
- `device_token` : 32 octets aléatoires ; le serveur ne stocke que leur sha256.
- `auth_key` : sous-clé dérivée de la clé de famille (§6). Le serveur en stocke le sha256. Elle sert seulement à rejoindre la famille ou à la recréer ; elle ne déchiffre rien.

**Erreurs** (`{error, server_epoch}`) :
- `401 unknown_device` : le jeton est inconnu, donc le serveur a été vidé et le client recrée sa famille (§7.2) ;
- `403 revoked` : l'appareil est révoqué ;
- `404 unknown_family` : `/v1/join` par les mots, alors que la famille n'existe pas (on la recrée) ;
- `409 too_many_devices` : plus de 20 appareils actifs ;
- `413 quota_exceeded` ou `blob_too_large` : le lot entier est refusé ;
- `429 rate_limited`.

Un push d'un enregistrement au même hlc que celui stocké est `accepted`, sans réécriture : c'est une reprise après crash.

**Protection :**
- rate-limit :
  - 5 requêtes/s par IP, avec une rafale de 120 ;
  - 2 requêtes/s par appareil ;
  - création et rejoindre : 1 toutes les 30 s par IP, avec une rafale de 10 ;
- quota de 200 Mo par famille ; au plus 1000 familles ;
- blob plafonné à 1 Mo, 200 enregistrements par push, 500 par pull ;
- logs sans contenu : méthode, chemin, statut et durée.

### 5.4 Moteur client

Déclenché au démarrage, au retour au premier plan, au retour du réseau (NetInfo est déjà une dépendance), 5 s après une modification locale, puis toutes les 15 min au premier plan.

1. **Push** : lignes `dirty` de `sync_rows`, lues dans leur table, sérialisées, chiffrées et envoyées par lots. `dirty = 0` seulement pour les `accepted`.
2. **Pull** : depuis `cursor`, déchiffrement et vérification du tag. Si le hlc reçu dépasse le hlc local, l'enregistrement est appliqué (`applying = 1`) ; sinon il est ignoré, et la version locale repartira au push.
3. **Cursor** : `cursor = next` est sauvé dans la même transaction que l'application du lot.
4. **Rafraîchissement** : `AppProvider` recharge le snapshot, comme après un `mutate`.

Tout est idempotent : un crash au milieu d'un lot rejoue le lot.

## 6. Chiffrement de bout en bout

### 6.1 Clés

```
seed      = 16 octets aléatoires (128 bits) — c'est ce que représentent les 12 mots
K_root    = HKDF-SHA256(seed, info = "arivo-sync-v1")
family_id = base64url(HKDF(K_root, "family-id"))[0..22]
K_enc     = HKDF(K_root, "enc")      -- XChaCha20-Poly1305
K_mac     = HKDF(K_root, "mac")      -- HMAC des kid
auth_key  = HKDF(K_root, "auth")     -- envoyée au serveur pour rejoindre/recréer (stockée hachée)
```

- Les 12 mots (BIP39, liste française ou anglaise) suffisent à tout retrouver : la famille, l'accès au serveur et le déchiffrement.
- Bibliothèques :
  - `@noble/ciphers` et `@scure/bip39`, de la même famille que `@noble/hashes` déjà utilisé pour le PIN ; pur JS, fonctionnent sous Hermes et sur le web ;
  - aléa par `expo-crypto.getRandomBytes`.

### 6.2 Stockage de la clé sur le téléphone

- **Android** : `seed` dans `expo-secure-store` (Keystore matériel). Il n'est jamais dans SQLite ni dans la sauvegarde JSON.
- **PWA iPhone** : pas de Keystore. Le seed va dans IndexedDB, chiffré par une clé WebCrypto non extractible.
  - C'est moins fort qu'Android : risque documenté.
  - Option : exiger le PIN Arivo pour déverrouiller la clé, avec un PBKDF2 déjà en place.
- L'écran « Afficher les mots de récupération » est derrière le PIN ou la biométrie, comme le verrou actuel.

### 6.3 Ajouter un téléphone par QR

1. Téléphone A (membre) : Réglages > Synchro famille > « Ajouter un téléphone ». A crée une invitation (`/v1/families/{id}/invites`).
2. A affiche un QR : `arivo-sync:1?u=<server_url>&i=<invite>&s=<seed base64url>`.
   - Le seed passe d'écran à caméra et ne touche jamais le serveur.
   - L'invitation est à usage unique et dure 10 min.
3. Téléphone B scanne le QR, appelle `/v1/join`, stocke le seed, puis fait un pull complet. Sa base locale doit être vide, sinon il demande : « fusionner mes données » (tout pousser) ou « remplacer » (effacer en local d'abord).
4. **Scan** : il faut `expo-camera`, nouveau module natif.
   - Cela demande un nouveau build et la permission CAMERA, en usage ponctuel, acceptée par Play.
   - Sur la PWA, expo-camera scanne avec `BarcodeDetector` : Chrome Android l'a, Safari iPhone non.
     - Sans scan, le texte du QR est affiché et peut se saisir sur l'autre téléphone.
     - Les 12 mots restent toujours possibles.
   - Génération du QR : `qrcode-generator` (pur JS), dessiné avec `react-native-svg`.
5. Le nom de chaque appareil (par exemple « Android · Pixel 7 ») est chiffré avec la clé de la famille (`label`) : le serveur ne le lit pas.

### 6.4 Clé de récupération

- À la création de la famille : écran des 12 mots, puis vérification de 3 mots tirés au hasard. Sans cette vérification, la famille n'est pas activée.
- Alternative : « Imprimer » un QR (même contenu que les mots, sans invitation), en PDF.
- Récupération : saisir les 12 mots ou scanner le QR imprimé, puis `/v1/join` avec `{family_id, auth_key}`, puis un pull complet.

### 6.5 Téléphone perdu ou volé

- La révocation coupe son accès au serveur, mais il garde sa copie locale et le seed.
- La rotation de clé (nouveau seed, tout rechiffrer, redistribuer par QR) est prévue en V2 ; risque documenté.

## 7. Reprise après crash ou changement de serveur

### 7.1 Les téléphones sont la source de vérité

Chaque téléphone a la copie complète, déchiffrée. Le serveur n'est qu'un relais remplaçable.

### 7.2 Serveur vidé ou nouveau serveur

Chaque réponse renvoie `server_epoch`. Si l'epoch diffère de `sync_state.server_epoch`, ou si le serveur répond « famille inconnue » :
1. le client rappelle `POST /v1/families` avec son `family_id` et son `auth_key`, ce qui recrée la famille ;
2. il remet `cursor = 0` et marque toutes ses lignes `dirty` ;
3. il pousse tout, puis tire.

Plusieurs téléphones qui le font en même temps convergent : l'upsert conditionnel sur hlc rend l'opération idempotente.

**Changement de domaine** : `server_url` est un réglage (caché, modifiable par un QR d'administration). Le domaine stable `sync.evolueoo.com` évite d'en avoir besoin.

### 7.3 Sauvegarde du VPS

La base ne contient que du chiffré : on peut la copier hors du VPS sans exposer les données.
- **Chaque nuit** (`arivo-sync-backup.timer`, 03:30 UTC) : `server/sync/deploy/backup.py` fait un snapshot cohérent par l'API backup de sqlite3 (le CLI sqlite3 n'est pas installé sur le VPS), le compresse et le chiffre avec gpg (AES256) dans `/var/backups/arivo-sync/{daily,weekly}`.
  - Rétention : 7 sauvegardes quotidiennes et 4 hebdomadaires (copie du dimanche).
  - La phrase de passe est sur le VPS seulement, dans `/etc/arivo-sync/backup.key` (root, 600) ; il faut en garder une copie hors du VPS.
  - Restauration : `python3 /opt/arivo-sync/backup.py --restore <fichier.gpg> <sortie.db>` (refuse d'écrire sur la base en service).
  - **Pas encore** de copie hors du VPS : le stockage externe (B2/S3, autre machine) reste à choisir.
- **Test de restauration mensuel** : restaurer dans un conteneur jetable, puis vérifier `PRAGMA integrity_check` et le nombre d'enregistrements.
- Une restauration ancienne n'est pas grave : au premier contact, les téléphones repoussent ce qui manque (hlc plus récents).

### 7.4 Tous les téléphones et la clé sont perdus

- Les données sont **irrécupérables**, par conception : le serveur et ses sauvegardes ne contiennent que du chiffré, et personne, nous compris, ne peut les lire.
- C'est le prix du E2E. Il faut le dire clairement à l'activation :
  - écran d'avertissement ;
  - vérification des mots ;
  - rappel tous les 6 mois : « Vos mots de récupération sont-ils toujours rangés ? ».
- Filets de sécurité :
  - les mots ou le QR imprimé suffisent tant qu'un exemplaire existe ;
  - un seul téléphone survivant suffit (il peut réafficher les mots) ;
  - l'export JSON existant reste possible, mais il est en clair : le signaler.
- Alternative, si l'utilisateur la préfère : un mode « clé déposée chez Arivo » (non E2E). Non proposé par défaut.

## 8. Découpage en étapes (un commit par étape, sur main)

| # | Étape | Contenu | Estimation | Risques |
|---|---|---|---|---|
| 1 | Migration v12 | `uid` + index uniques + triggers uid, `sync_state`, `sync_rows`, triggers dirty/tombstone (inactifs tant que la synchro est désactivée) ; sauvegarde JSON v11 ; tests de migration sur données v11, cascades et `applying` | 1 j | Triggers sur la PWA (OPFS) à vérifier ; performance des triggers sur un gros import |
| 2 | Domaine sync pur | HLC ; sérialisation ligne ↔ enregistrement (FK en uid) ; LWW ; plan d'application ordonné ; règles §3.3 (résurrection, double paiement, schéma plus récent) ; vitest | 2–3 j | Le cœur : cas tordus à couvrir par les tests |
| 3 | Crypto | `@noble/ciphers`, `@scure/bip39`, dérivations, chiffrement et déchiffrement, QR payload ; vecteurs de test | 1 j | Performance sous Hermes sur un vieux téléphone (à mesurer : 10 000 enregistrements) |
| 4 | Serveur | `server/sync/` : API §5.3, SQLite, rate-limit, quotas ; tests unittest | 2 j | — |
| 5 | Infra VPS (fait) | DNS (par l'utilisateur), nouveau vhost + certbot, unité systemd, sauvegarde chiffrée locale + test de restauration ; copie externe à venir | 1 j | Ne toucher à aucun vhost existant ; configtest avant reload |
| 6 | Moteur client | push/pull, curseur, reprises, déclencheurs NetInfo et premier plan, rechargement de l'AppProvider ; tests avec un faux serveur | 2 j | Batterie et données : pas de synchro en arrière-plan quand l'app est fermée en V1 |
| 7 | UI Synchro famille | créer une famille, mots + vérification, ajouter un téléphone (QR), rejoindre (scan ou code), liste et révocation des appareils, état « synchronisé il y a… », bandeau de conflit ; i18n fr/en | 3 j | `expo-camera` : nouveau build natif et permission caméra |
| 8 | Reprise | détection du changement d'epoch, re-création de la famille, repush complet ; récupération par les mots ; effacer/restaurer en mode famille | 1 j | Effacement propagé par erreur (§2.3) : couvrir par les tests |
| 9 | Factures | blobs séparés, option dans les réglages, plafond | 1 j | Volume de données mobiles |
| 10 | Recette multi-appareils | 2 émulateurs Android + PWA ; hors ligne croisé, horloge décalée, double paiement, serveur vidé, restauration VPS | 2 j | — |

**Avancement (décembre 2026)** : étapes 1 à 4 et 6 à 8 codées sur main, non poussées ; l'étape 5 attend le feu vert ; les étapes 9 et 10 restent à faire.
- Migration v13 (étape 6) : `sync_pending`, `sync_conflicts`, et l'état de la dernière synchro dans `sync_state`.
- Reprise (étape 8) : sur un serveur vidé, chaque ligne repart avec son propre hlc, pas un hlc neuf. Ainsi, deux téléphones qui reprennent en même temps ne s'écrasent pas.

**Total : environ 16 à 18 jours.** Une première version utile (étapes 1 à 8, sans les factures) prend environ 13 jours. Le versionCode monte à l'étape 7 (nouveau module natif).

## 9. Décisions à valider par l'utilisateur

1. E2E par défaut, avec perte définitive si les téléphones et les mots sont perdus ? Ou proposer aussi le mode « clé déposée » ?
2. LWW par enregistrement en V1, d'accord ?
3. Réglages partagés : la liste du §2, d'accord ?
4. Factures synchronisées : oui, mais désactivées par défaut ?
5. DNS `sync.evolueoo.com` et stockage externe pour les sauvegardes restic : lequel ?
