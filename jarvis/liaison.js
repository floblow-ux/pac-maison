// Jarvis sur le téléphone. Cette page publique ne contient que la liaison : l'interface et les données viennent du PC,
// chiffrées de bout en bout. Le serveur EMQX ne transporte que des messages illisibles pour lui.
(function () {
'use strict';
var $ = function (i) { return document.getElementById(i); }, enc = new TextEncoder(), dec = new TextDecoder(), S = window.crypto && crypto.subtle, C = null, monte = false, tirage = '';
var garde = { lis: function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, ecris: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }, ote: function (k) { try { localStorage.removeItem(k); } catch (e) { } } };
function ecran(t, d, bouton, form) { if (monte) return bandeau(d); $('t').textContent = t; $('d').innerHTML = ''; [].concat(d).forEach(function (x) { var p = document.createElement('p'); p.textContent = x; $('d').appendChild(p); }); $('r').hidden = !bouton; $('f').hidden = !form; }
var tB; function bandeau(t) { var b = $('band'); if (!b) { b = document.createElement('div'); b.id = 'band'; b.setAttribute('role', 'status'); b.style.cssText = 'position:fixed;left:16px;right:16px;top:12px;z-index:9;background:#eef4ff;color:#0b1530;border-radius:14px;padding:12px 16px;font:600 16px Barlow,sans-serif;text-align:center;pointer-events:none'; document.body.appendChild(b); } b.textContent = [].concat(t).join(' '); b.hidden = !t; }

// ---------- Chiffrement ----------
function hex(b) { return [].map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
function hasard(n) { return crypto.getRandomValues(new Uint8Array(n)); }
function colle() { var n = 0, o, p = 0, a = [].slice.call(arguments); a.forEach(function (x) { n += x.length; }); o = new Uint8Array(n); a.forEach(function (x) { o.set(x, p); p += x.length; }); return o; }
async function derive(k) {
  var h = await S.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), f = async function (t) { return new Uint8Array(await S.sign('HMAC', h, enc.encode(t))); };
  var aes = async function (t, u) { return S.importKey('raw', await f(t), 'AES-CBC', false, [u]); }, mac = async function (t, u) { return S.importKey('raw', await f(t), { name: 'HMAC', hash: 'SHA-256' }, false, [u]); };
  return { id: hex(await f('jarvis id')).slice(0, 16), chE: await aes('jarvis tel chiffre', 'encrypt'), siE: await mac('jarvis tel signe', 'sign'), chR: await aes('jarvis pc chiffre', 'decrypt'), siR: await mac('jarvis pc signe', 'verify') };
}
async function ferme(t) { var iv = hasard(16), m = colle(iv, new Uint8Array(await S.encrypt({ name: 'AES-CBC', iv: iv }, C.chE, enc.encode(t)))); return colle(m, new Uint8Array(await S.sign('HMAC', C.siE, m))); }
async function ouvre(b) { if (b.length < 64) return null; var m = b.slice(0, -32); if (!await S.verify('HMAC', C.siR, b.slice(-32), m)) return null; return new Uint8Array(await S.decrypt({ name: 'AES-CBC', iv: m.slice(0, 16) }, C.chR, m.slice(16))); }
async function deplie(b) { return dec.decode(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }

// ---------- MQTT sur WebSocket ----------
var ws = null, pret = false, tampon = new Uint8Array(0), vu = 0, tRe, delai = 1000, attendent = [], demandes = {}, voulu = true;
function reseau() { var c = garde.lis('jarvisReseau') || garde.lis('pacConn') || {}; return c.url && c.pass ? c : null; }
function txt(t) { var b = enc.encode(t); return colle(new Uint8Array([b.length >> 8, b.length & 255]), b); }
function envoie(tete, corps) { var l = [], n = corps.length; do { var b = n % 128; n = Math.floor(n / 128); l.push(n > 0 ? b | 128 : b); } while (n > 0); ws.send(colle(new Uint8Array([tete].concat(l)), corps)); }
function connecte() {
  clearTimeout(tRe); if (ws || !C || !voulu) return; var r = reseau(); if (!r) return ecran('Mot de passe EMQX', 'Le même que dans ton appli Maison. Il reste sur ce téléphone.', false, true);
  var w = ws = new WebSocket(r.url, 'mqtt'), t = setTimeout(function () { w.close(); }, 12000); w.binaryType = 'arraybuffer'; tampon = new Uint8Array(0);
  w.onopen = function () { envoie(0x10, colle(txt('MQTT'), new Uint8Array([4, 0xC2, 0, 60]), txt('jarvis-tel-' + hex(hasard(5))), txt(r.user || ''), txt(r.pass))); };
  w.onmessage = function (e) { if (ws !== w) return; vu = Date.now(); tampon = colle(tampon, new Uint8Array(e.data)); lis(t); };
  w.onclose = function () { clearTimeout(t); if (ws !== w) return; ws = null; pret = false; coupees(); if (!voulu) return; tRe = setTimeout(connecte, delai); delai = Math.min(30000, delai * 2); if (delai > 3000) ecran('Pas de connexion', 'Je n\'arrive pas à joindre le serveur. Je réessaie.', true); };
}
function lis(t) {
  for (;;) {
    var i = 1, m = 1, n = 0, b; if (tampon.length < 2) return; do { if (i >= tampon.length) return; b = tampon[i++]; n += (b & 127) * m; m *= 128; } while (b & 128); if (tampon.length < i + n) return;
    var h = tampon[0] >> 4, c = tampon.slice(i, i + n); tampon = tampon.slice(i + n);
    if (h === 2) { clearTimeout(t); if (c[1]) { voulu = false; ws.close(); garde.ote('jarvisReseau'); return ecran('Mot de passe EMQX refusé', 'Tape-le à nouveau, le même que dans ton appli Maison.', false, true); } envoie(0x82, colle(new Uint8Array([0, 1]), txt('flo-pac/jarvis/tel/' + C.id), new Uint8Array([0]))); }
    else if (h === 9) { pret = true; delai = 1000; if (monte) bandeau(''); var a = attendent; attendent = []; a.forEach(function (f) { f(true); }); }
    else if (h === 3) recu(c.slice(2 + (c[0] << 8 | c[1])));
  }
}
async function recu(b) {
  try { var x = await ouvre(b); if (!x) return; var q = demandes[dec.decode(x.slice(2, 18))]; if (!q || x[0] >= x[1]) return; q.m[x[0]] = x.slice(18); for (var i = 0; i < x[1]; i++) if (!q.m[i]) return; var o = JSON.parse(await deplie(colle.apply(null, q.m))); if (o.n !== q.n) return; q.fin(null, o.r); } catch (e) { }
}
setInterval(function () { if (!pret) return; if (Date.now() - vu > 70000) return ws.close(); if (Date.now() - vu > 25000) try { envoie(0xC0, new Uint8Array(0)); } catch (e) { } }, 10000);
// Page masquée : on coupe au bout d'une minute. Au retour, on se reconnecte tout de suite.
var tCache; document.addEventListener('visibilitychange', function () { clearTimeout(tCache); if (document.hidden) tCache = setTimeout(function () { voulu = false; if (ws) ws.close(); }, 60000); else { voulu = true; delai = 1000; if (ws && Date.now() - vu > 40000) ws.close(); connecte(); if (monte) setTimeout(function () { coucou(true); }, 300); } });

// ---------- Demandes au PC ----------
var RELANCE = /^(morceau|pousse|lire|etat|coucou|code|titres|claudeEtat|fbxEtat|tvEtat|meteo)$/;   // sans effet dans la maison : on peut les renvoyer après une coupure
function coupees() { for (var k in demandes) demandes[k].fin(new Error('coupure')); }
function branche(ms) { return new Promise(function (ok, ko) { if (pret) return ok(); var t = setTimeout(function () { ko(new Error('hors ligne')); }, ms); attendent.push(function () { clearTimeout(t); ok(); }); connecte(); }); }
async function un(a, p, ms) {
  await branche(9000); var n = hex(hasard(16)), corps = { n: n, t: Date.now(), a: a, p: p }; if (!monte) corps.nom = modele(); var b = await ferme(JSON.stringify(corps));
  return new Promise(function (ok, ko) { var k = n.slice(0, 16), t = setTimeout(function () { demandes[k] && demandes[k].fin(new Error('délai')); }, ms); demandes[k] = { n: n, m: [], fin: function (e, r) { clearTimeout(t); delete demandes[k]; if (e) ko(e); else ok(r); } }; try { envoie(0x30, colle(txt('flo-pac/jarvis/pc/' + C.id), b)); } catch (e) { demandes[k].fin(e); } });
}
async function demande(a, p, ms) { for (var i = 0; ; i++) try { return await un(a, p, ms || 100000); } catch (e) { if (e.message === 'délai' || i >= 2 || !RELANCE.test(a)) throw e; } }
function modele() { var m = navigator.userAgent.match(/Android [^;)]*; ([^;)]+?)(?: Build|\))/); return m && m[1] !== 'K' ? m[1] : 'Téléphone de Flo'; }
var fetch0 = window.fetch.bind(window);
window.fetch = function (u, o) {
  if (typeof u !== 'string' || u.indexOf('/api/') !== 0) return fetch0(u, o); o = o || {};
  return new Promise(function (ok, ko) { if (o.signal) o.signal.addEventListener('abort', function () { ko(new Error('abandon')); }); var p = {}; try { p = JSON.parse(o.body || '{}'); } catch (e) { } demande(u.slice(5), p).then(function (r) { ok({ ok: true, json: function () { return Promise.resolve(r); } }); }, ko); });
};

// ---------- Mise en place de l'interface, reçue du PC ----------
function script(t) { var e = document.createElement('script'); e.textContent = t; document.body.appendChild(e); }
function installe(F) {
  var d = new DOMParser().parseFromString(F['jarvis.html'], 'text/html'), st = document.createElement('style'); [].forEach.call(d.querySelectorAll('style'), function (x) { st.textContent += x.textContent; }); [].forEach.call(d.querySelectorAll('script'), function (x) { x.remove(); });
  $('s0').remove(); document.head.appendChild(st); document.body.innerHTML = d.body.innerHTML; monte = true;
  window.WEB = true; window.SAT = 'telephone'; window.JETON = '';
  window.MAISON = F['index.html'].replace(/<script[\s\S]*<\/script>/, function () { return '<script>window.SAT="telephone";window.WEB=true;window.JETON="";window.fetch=parent.fetch<\/script><script>' + F['appli.js'].replace(/<\/script/gi, '<\\/script') + '<\/script>'; });
  var eveil = null; window.Pont = { web: true, jeton: function () { return ''; }, genre: function () { return 'telephone'; }, veille: function () { }, page: function () { return false; }, minuteur: function () { return false; }, pret: function () { },
    humeur: function (h) { if (h !== 'repos' && !eveil && navigator.wakeLock) { eveil = true; navigator.wakeLock.request('screen').then(function (l) { if (eveil) eveil = l; else l.release(); }, function () { eveil = null; }); } else if (h === 'repos' && eveil) { if (eveil.release) eveil.release(); eveil = null; } },
    maison: function () { location.href = '../index.html'; }, delie: function () { if (!confirm('Délier ce téléphone de Jarvis ?')) return; garde.ote('jarvisCle'); garde.ote('jarvisCode'); garde.ote('jarvisReseau'); location.reload(); } };
  script(F['satellite.js']); script(F['jarvis.js']); if (promesse) proposeIcone();
}
async function coucou(suite) {
  if (!C) return; if (!suite) ecran('Jarvis', 'Je cherche ton PC…');
  try {
    var r = await demande('coucou', {}, 12000); if (r.err) return ecran('Jarvis', r.err, true); if (suite) { bandeau(''); if (r.ok.code !== tirage) location.reload(); return; } tirage = r.ok.code; garde.ecris('jarvisCle', cleTexte); garde.ote('jarvisNeuf');
    var F = garde.lis('jarvisCode'); if (!F || F.v !== tirage) { ecran('Jarvis', 'Je charge l\'interface depuis le PC, une seule fois.'); var c = await demande('code', {}, 60000); if (c.err) throw new Error(c.err); F = { v: tirage, f: c.ok }; garde.ecris('jarvisCode', F); }
    installe(F.f);
  } catch (e) { if (!voulu && !document.hidden) return; ecran('Ton PC ne répond pas', suite ? 'Ton PC ne répond pas. Je réessaie.' : garde.lis('jarvisCle') ? ['Jarvis tourne sur ton PC. Allume-le et ouvre Maison.', 'Je réessaie toute seule.'] : ['Le code a peut-être expiré. Demandes-en un nouveau sur le PC : fenêtre Jarvis, Réglages, « Relier un téléphone ».'], true); clearTimeout(coucou.t); coucou.t = setTimeout(function () { if (!document.hidden) coucou(suite); }, 12000); }
}
var promesse = null; window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); promesse = e; if (monte) proposeIcone(); }); window.addEventListener('appinstalled', function () { promesse = null; var b = $('jico'); if (b) b.remove(); });
function proposeIcone() { if ($('jico') || !$('jex')) return; var b = document.createElement('button'); b.id = 'jico'; b.type = 'button'; b.textContent = 'Ajouter à l\'écran d\'accueil'; b.onclick = function (e) { e.stopPropagation(); promesse.prompt(); }; $('jex').insertBefore(b, $('jex').firstChild); }

// Le mot de passe EMQX déjà enregistré ici par l'appli pompe à chaleur, affiché seulement si Flo le demande, pour le recopier sur le PC.
function montreMdp() {
  var c = garde.lis('pacConn'), p = document.createElement('p'); if (!c || !c.pass) { p.textContent = 'Aucun mot de passe EMQX n\'est enregistré dans ce navigateur. Ouvre cette page dans celui de ton appli pompe à chaleur.'; $('d').appendChild(p); return; }
  var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Voir mon mot de passe EMQX'; $('d').appendChild(b);
  b.onclick = function () { b.remove(); p.style.cssText = 'color:#fff;font-size:22px;line-height:1.6;word-break:break-all;-webkit-user-select:text;user-select:text;font-family:ui-monospace,monospace'; p.textContent = 'Identifiant : ' + (c.user || ''); p.appendChild(document.createElement('br')); p.appendChild(document.createTextNode('Mot de passe : ' + c.pass)); $('d').appendChild(p); };
}
// ---------- Départ ----------
var cleTexte = '', h = location.hash.match(/^#k=([\w-]{43})$/); if (h) { cleTexte = h[1]; garde.ecris('jarvisNeuf', cleTexte); try { history.replaceState(null, '', location.pathname); } catch (e) { } } else cleTexte = garde.lis('jarvisCle') || garde.lis('jarvisNeuf') || '';
$('r').onclick = function () { voulu = true; delai = 1000; connecte(); coucou(); };
$('f').onsubmit = function (e) { e.preventDefault(); var p = $('mp').value; if (!p) return; var c = garde.lis('pacConn') || {}; garde.ecris('jarvisReseau', { url: c.url || 'wss://sef69941.ala.us-east-1.emqxsl.com:8084/mqtt', user: c.user || 'flo', pass: p }); $('mp').value = ''; voulu = true; delai = 1000; if (ws) ws.close(); ws = null; coucou(); };
if (!S || !window.DecompressionStream) ecran('Navigateur trop ancien', 'Mets Chrome à jour depuis le Play Store, puis reviens ici.');
else if (!cleTexte) { ecran('Relier Jarvis à ton PC', ['Sur le PC, dans la fenêtre Jarvis : Réglages, puis « Relier un téléphone ».', 'Scanne le QR code affiché avec l\'appareil photo de ce téléphone.']); montreMdp(); }
else derive(Uint8Array.from(atob(cleTexte.replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); })).then(function (c) { C = c; coucou(); });
window.addEventListener('hashchange', function () { if (/^#k=/.test(location.hash)) location.reload(); });
})();
