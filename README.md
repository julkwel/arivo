# Arivo

Budget perso hors ligne (Expo SDK 58 · React Native · TypeScript · expo-sqlite · expo-router). FR/EN, multi-devises (MGA par défaut), montants en entiers dans l'unité mineure de chaque devise.

## Lancer

```bash
npm install
npx expo start          # puis : a = Android, i = iOS, ou scanner le QR avec Expo Go
npm run android         # émulateur Android
```

Expo Go suffit (SQLite, notifications locales, biométrie Android). Face ID iOS demande un build de dev : `npx expo run:ios`.

## Vérifications

```bash
npm test          # domaine, migrations SQLite (node:sqlite), traductions (vitest)
npm run typecheck # tsc --noEmit
npm run lint      # expo lint
```

## APK Android (release, local)

```bash
npm run apk       # prebuild + ./gradlew assembleRelease → dist/arivo.apk
adb install -r dist/arivo.apk
```

Il faut un JDK 17+ et le SDK Android (`ANDROID_HOME`, par défaut `~/Library/Android/sdk`). `android/` est régénéré à chaque build (CNG) : ne pas le modifier, passer par `app.json` ou `plugins/`.

Icône et splash : générés depuis le logo officiel `assets/logo.png` par `node scripts/icons.cjs` (icône iOS, icône adaptative Android avec monochrome, favicon, image du splash ; fond `#01022A`). Le prebuild en tire ensuite les mipmap Android.

Signature (`plugins/withReleaseSigning.js`) : la keystore et ses mots de passe restent hors du dépôt, dans `~/.arivo/signing.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`). Sans ce fichier (ou s'il manque une clé, ou la keystore), le build release échoue : un APK signé avec la clé de debug ne peut pas mettre à jour l'app installée. Les builds debug gardent la keystore de debug. Garder une copie de la keystore : sans elle, impossible de publier une mise à jour.

APK pour téléphones ARM seulement (`plugins/withReleaseAbis.js` et `-PreactNativeArchitectures` dans `scripts/build-apk.sh`) : arm64-v8a et armeabi-v7a, sans x86/x86_64 (émulateurs, quelques Chromebooks), pour un fichier plus léger et moins de téléchargements coupés. Un seul `/arivo.apk` pour tous les téléphones. Les builds debug gardent tous les ABI pour l'émulateur.

## Landing (https://arivo.evolueoo.com)

Page statique dans `landing/` (HTML/CSS, sans build). Sur le VPS, `/var/www/arivo` est un clone de ce dépôt (deploy key en lecture seule) et Apache sert `landing/`. Le bouton mène à la fiche Google Play (https://play.google.com/store/apps/details?id=app.arivo.com) ; `/arivo.apk` y redirige aussi (301 dans le vhost). L'ancien APK (1.1.2, `com.arivo.app`) reste dans `/var/www/arivo-files/arivo.apk` mais n'est plus servi.

```bash
./deploy.sh                        # git pull de main sur le VPS (pousser avant)
```

## Google Play

```bash
sh scripts/build-aab.sh   # prebuild + ./gradlew bundleRelease → dist/arivo.aab (signé, ARM seulement)
```

Incrémenter `android.versionCode` dans `app.json` à chaque envoi. Les autorisations inutiles ajoutées par des bibliothèques sont retirées par `android.blockedPermissions` (Google Play refuse READ_MEDIA_IMAGES : le scan passe par le sélecteur de photos système).

Ancien compteur de téléchargements de l'APK (plus affiché depuis la publication sur Google Play) : Apache envoie chaque requête `/arivo.apk` à `server/download-counter.py` (CustomLog en pipe dans le vhost). Seuls comptent les téléchargements complets : les octets livrés doivent couvrir tout le fichier. Chrome sur Android télécharge en parallèle (une 200 et deux ou trois plages 206, chacune annulée quand elle atteint la suivante) : les requêtes d'un même client (IP + navigateur, hachés, en mémoire seulement) sont fusionnées. Une requête compte en entier si la connexion n'est pas coupée (`%X`) et que les octets envoyés (`%O`) ≥ taille, sinon pour une borne basse tirée de `%O`. Pas les HEAD, coupures ni robots (aperçus de liens, crawlers). Format du CustomLog : `%a %m %>s %B %O %X %{Content-Length}o "%{Content-Range}o" "%{User-Agent}i"`. Le total est dans `/var/www/arivo-files/downloads.json` (hors du clone, sans IP), servi sous `/downloads.json`. Après une modification du script : `systemctl reload apache2` sur le VPS. Tests : `python3 -m unittest discover server`.

## Version web iPhone (https://arivo.evolueoo.com/app/)

PWA restreinte pour iPhone (Safari › Partager › Sur l'écran d'accueil), même code via react-native-web.

```bash
npm run build:web     # export Expo web dans dist/web, préfixe /app (app.config.js, seulement pour le web)
./deploy.sh --web     # copie dist/web (tar) vers /var/www/arivo-web sur le VPS
```

- SQLite dans le navigateur (expo-sqlite, WebAssembly + OPFS) : il faut une page isolée, d'où les en-têtes COOP/COEP sur `/app` dans le vhost (et dans `metro.config.js` pour `npx expo start --web`). Les données restent dans le stockage de Safari : sauvegarde JSON conseillée.
- `public/` : gabarit HTML (meta iOS, enregistrement du service worker), manifest, `sw.js` (pages en réseau d'abord, bundles hachés en cache), icônes générées par `scripts/icons.cjs`.
- Variantes `.web.ts` : PIN haché dans `localStorage` (pas de Keychain), pas de Face ID, de rappels ni de masquage de l'aperçu ; sauvegardes et CSV en téléchargement ; `src/ui/alert` remplace `Alert.alert` (sans effet en web) par `window.confirm`. Cours MCB via le proxy Apache `/app/mcb-rates` (mcb.mg bloque le CORS). Android et iOS natifs inchangés.

## Architecture

- `src/domain/` : calculs purs, sans React ni SQLite (soldes, récurrents, prévisions, analytics, historique, export/validation). Tests dans `src/domain/__tests__`.
- `src/db/` : schéma SQLite + migrations (`PRAGMA user_version`) et repository.
- `src/state/` : `AppProvider` charge la base, expose données, thème, i18n et `mutate()` (écrit puis recharge).
- `src/services/` : notifications, sauvegarde (fichiers/partage), PIN/biométrie.
- `src/ui/` : composants, graphiques SVG, thème clair/sombre. `src/app/` : écrans (expo-router).
- `src/i18n/` : FR/EN complets (`fr.ts` définit le type, `en.ts` doit le suivre). Un test vérifie que les deux ont les mêmes clés et qu'aucun texte n'est en dur dans `src/app` et `src/ui`.
- Formatage : `useApp().money` (montants, compact, nombres) selon la langue ; `formatDate`/`formatMonth` dans `src/i18n`.

## Règles métier

- Les soldes sont **dérivés** : solde initial + opérations. Modifier ou supprimer une opération recalcule tout.
- Virement : une seule opération, source −(montant + frais), destination +montant. Ni dépense ni revenu (stats, budgets, rapports) : seuls les frais comptent comme dépense. Le solde source peut devenir négatif : le virement passe, l'écran le signale après l'enregistrement et l'Accueil garde l'alerte « compte négatif ». Dans l'Historique filtré sur un compte, il apparaît des deux côtés (« → Épargne » −, « ← Principal » +).
- Virement récurrent (Récurrents › Virement, migration v6 : `recurrings.kind` et `to_account_id`, sauvegarde v5) : deux comptes de même devise. Il est fait **automatiquement** à chaque échéance (au lancement et au changement de jour, `dueTransfers` + `makeDueTransfers`), daté de l'échéance, une fois seulement (enregistrement `paid` dans la même transaction SQLite). Jamais avant le jour de création du récurrent. Supprimer ou annuler un virement déjà fait marque l'échéance « ignorée », sans le refaire. Si un compte manque, est archivé ou a changé de devise, l'échéance reste en retard et se paie à la main. Pas de rappel ; hors des totaux de dépenses fixes ; dans les prévisions seulement s'il sort des comptes comptés (épargne exclue).
- Récurrents : une échéance n'impacte le solde qu'une fois payée (une opération est créée). La table `occurrence_records` a une clé unique (récurrent, échéance) : pas de double paiement. Supprimer l'opération de paiement remet l'échéance à payer.
- Les échéances antérieures au mois de création d'un récurrent sont ignorées.
- Code PIN (6 chiffres, proposé au premier lancement, géré dans Réglages) : demandé à l'ouverture et après 30 s en arrière-plan. Jamais en clair : PBKDF2-SHA256 salé (`src/domain/pin.ts`, `@noble/hashes`, coût stocké dans l'enregistrement) dans `expo-secure-store`, hors SQLite et hors sauvegardes JSON. Après 5 erreurs, délai de 30 s doublé à chaque nouvel échec (max 1 h), conservé au redémarrage. Biométrie en option (`expo-local-authentication`, repli sur le PIN). Les captures d'écran sont toujours permises : pas de FLAG_SECURE sur Android (il masquerait l'aperçu dans les apps récentes mais bloquerait aussi les captures) ; avec un PIN, l'aperçu est flouté dans le sélecteur d'apps iOS (`expo-screen-capture`), ce qui n'empêche pas les captures. Les anciens PIN (SHA-256 dans `settings`) sont migrés au premier déverrouillage.
- Langue par défaut : la première langue du téléphone parmi FR/EN (sinon FR à Madagascar, EN ailleurs). Choix dans Réglages et au premier lancement.

## Prêts

- Registre séparé (Comptes › Prêts accordés, carte sur l'Accueil s'il reste de l'argent à recevoir) : un prêt par client, en Ariary. Il ne touche pas les soldes des comptes.
- Intérêts simples en % du capital, pour toute la durée : total dû = capital + intérêts (arrondis à l'Ariary). Remboursé = somme des remboursements ; reste = total dû − remboursé (`src/domain/loans.ts`, testé).
- Remboursements partiels datés : montant > 0, jamais plus que le reste (revérifié dans la transaction SQLite), pas avant la date du prêt. Modifier un prêt ne peut pas faire passer le total dû sous le déjà remboursé.
- Statut : remboursé (reste 0), en retard (échéance facultative dépassée), sinon en cours. Tables `loans` et `loan_repayments` (migration v5, suppression en cascade) ; inclus dans la sauvegarde JSON (version 4).

## Devises et cours de change

- Chaque compte a sa devise (fixée dès qu'il a des opérations). La **devise principale** (Réglages, premier lancement) sert aux totaux, prévisions, stats et au seuil d'alerte (converti au changement).
- Transfert entre devises : montant débité dans la devise source, **montant reçu** dans la devise destination (proposé au cours du jour, modifiable).
- Revenu ou dépense en devise (« Devise du montant » dans Nouvelle opération) : converti dans la devise du compte au **cours de la date de l'opération** (`src/domain/foreign.ts`). Avec MCB vers l'Ariary : revenu au cours **achat**, dépense au cours **vente** ; sinon cours du marché. Un champ « Taux exact » facultatif remplace le cours par défaut. L'opération garde la devise, le montant saisi, le taux et le jour du cours (`original_currency`, `original_amount`, `rate`, `rate_date`, migration v4) ; `amount` est le montant converti, donc soldes, résumés et graphiques n'ont rien de spécial à faire.
- Historique des cours (`rate_days`/`rate_history`, `bank_rate_days`/`bank_rate_history`) : chaque téléchargement est gardé par jour de publication, valable jusqu'au jour où il a été vu pour la dernière fois. Cours du marché d'un jour passé : téléchargés à la demande (currency-api, un fichier par jour). La MCB ne publie que le cours du jour : sans cours pour la date, le plus proche connu est pris et l'écran le signale.
- Récurrent : n'importe quelle devise ; taux fixe facultatif, sinon cours du jour. Le paiement est saisi dans la devise du compte choisi.
- Cours : [open.er-api.com](https://open.er-api.com/v6/latest/USD) (gratuit, sans clé, MGA inclus, mis à jour chaque jour), secours [fawazahmed0/currency-api](https://github.com/fawazahmed0/exchange-api) (jsDelivr puis Cloudflare Pages). Frankfurter a été écarté : pas de MGA (taux BCE).
- Cours MCB Madagascar : `https://mcb.mg/webapi/mcb/getforexRate?c=MGA&_=<Date.now()>` (JSON `{ Html }` : tableau achat/vente en Ar pour CHF, EUR, GBP, MUR, USD, ZAR + date JJ/MM/AAAA, parsé dans `src/domain/bank.ts`). Toujours récupérés et affichés (écran Cours de change) ; « Source des conversions » = Marché ou MCB (Réglages et écran Cours). Avec MCB, conversion au cours moyen (achat + vente) / 2, et les devises non cotées par la MCB prennent le cours du marché. Si le site change de format, le parsing échoue proprement et le dernier cache MCB (ou le marché) est gardé.
- Hors ligne d'abord : cache SQLite (`exchange_rates`, `exchange_meta`, et `bank_rates`, `bank_rates_meta` pour la MCB, migration v3) avec date ; rafraîchi en arrière-plan quand NetInfo dit « connecté » et que le cache a plus de 12 h, ou par le bouton « Actualiser » (écran Cours de change). Avant le premier téléchargement, des cours intégrés (11/12/2026) sont utilisés.
- Migration v2 : comptes existants en MGA, récurrents EUR/USD gardent leur taux en Ar comme taux fixe, sans perte (testé dans `src/db/__tests__`). Sauvegardes v1 acceptées et converties.
