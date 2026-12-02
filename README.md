# PAC Maison — pilotage Wi-Fi de la PAC géothermie (France Géothermie Isara 13 C HE)

Le relais **Shelly 1 Gen3** remplace le récepteur radio Equation : son contact sec (O/I) ferme le contact « Thermostat d'ambiance » de la régulation FX05. Le thermostat (programme, modes, consignes) tourne **dans le relais** ; l'appli téléphone ne fait que régler et afficher.

```
Sondes H&T Gen3 ──MQTT──┐
                         ├── EMQX Cloud Serverless (gratuit) ──── Appli téléphone (GitHub Pages)
Relais Shelly 1 Gen3 ────┘
   └─ contact O/I ──> borne "Thermostat d'ambiance" de la PAC
```

## 1. Câblage du relais (disjoncteur coupé)
1. Couper le disjoncteur qui alimente le récepteur Equation, et l'interrupteur MARCHE de la PAC.
2. Ouvrir le récepteur Equation, repérer : alimentation 230 V (marron/bleu) et les 2 fils du contact vers la PAC (câble blanc).
3. Shelly 1 Gen3 : **L** ← phase (marron), **N** ← neutre (bleu), **O** et **I** ← les 2 fils du contact vers la PAC. SW et 12V non utilisés.
4. Placer le Shelly dans une boîte de dérivation. Garder le récepteur Equation : le rebrancher suffit pour revenir en arrière.

## 2. Mise en réseau (appli officielle Shelly Smart Control)
- Ajouter le relais et les 2 sondes au Wi-Fi **2,4 GHz**.
- Relais → Paramètres : état à la mise sous tension = **Éteint**, entrée **détachée**.
- Box Internet : réserver une **adresse IP fixe** pour le relais.
- Sondes : seuil de report de température le plus fin possible (0,5 °C ou moins).

## 3. Serveur MQTT gratuit (EMQX Cloud Serverless)
1. Créer un compte sur emqx.com → EMQX Cloud → **Serverless → Start for free**, plafond de dépense laissé à **0** (gratuit).
2. Access Control → Authentication → ajouter un identifiant + mot de passe.
3. Noter l'adresse du déploiement (Overview). Port appareils **8883** (mqtts), port appli **8084** (wss).

## 4. MQTT sur chaque Shelly (page web http://IP_DU_SHELLY → Settings → MQTT)
- Enable MQTT, serveur `sef69941.ala.us-east-1.emqxsl.com:8883`, SSL : TLS par défaut (sinon « TLS no validation »), identifiant/mot de passe EMQX.
- Cocher **Generic status update over MQTT** (indispensable pour les sondes) et **RPC status notifications**.
- **Préfixe MQTT** : noter celui de chaque sonde (ex. `ht-sejour`, `ht-chambre`) : il se saisit dans l'appli, onglet Réglages.

## 5. Script thermostat dans le relais
Page web du relais → **Scripts** → Créer → coller `thermostat_pac_shelly.js` → Enregistrer → **Démarrer** → activer **Run on startup**.

Secours local (facultatif, fonctionne sans Internet) : dans chaque sonde, action « température change » → URL
`http://IP_DU_RELAIS/script/1/sonde?n=0&t=${ev.tC}` (n=0 pour la sonde 1, n=1 pour la sonde 2).

## 6. Appli
Ouvrir l'adresse GitHub Pages sur le téléphone → menu du navigateur → **Ajouter à l'écran d'accueil**.
Réglages → Connexion → « Ma PAC » : `wss://sef69941.ala.us-east-1.emqxsl.com:8084/mqtt`, identifiant, mot de passe, préfixe `flo-pac`.
Puis Réglages → Sondes : saisir les préfixes MQTT des sondes et enregistrer.

## Sécurité de fonctionnement
- Aucune sonde à jour depuis le délai réglé (180 min par défaut) → contact ouvert, PAC au repos, alerte dans l'appli.
- 5 minutes minimum entre deux commutations du relais (en plus des temporisations CC/CCC de la FX05).
- Mode Vacances avec date de retour → repasse seul en Auto.
