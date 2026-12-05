// ============================================================
//  Thermostat PAC géothermie — script pour Shelly 1 Gen3
//  Remplace le récepteur radio Equation : le relais (bornes O/I)
//  ferme le contact "Thermostat d'ambiance" de la régulation FX05.
//
//  - Régulation 100 % locale (le relais décide seul)
//  - Réglages gardés dans la mémoire du Shelly (KVS)
//  - Échange avec l'appli via MQTT : <PFX>/state (état) et <PFX>/cmd
//  - Sondes H&T Gen3 lues par MQTT, + secours local par action HTTP :
//      http://<IP_DU_RELAIS>/script/<N°_SCRIPT>/sonde?n=0&t=${ev.tC}
// ============================================================

var PFX = "flo-pac";          // préfixe MQTT, identique dans l'appli
var MIN_CYCLE = 300;          // s mini entre deux commutations du relais
var LOOP_MS = 30000;          // période de régulation

var ST = {
  cfg: { m: "auto", sc: 20.5, sn: 18, sv: 14, sf: 7, h: 0.3, hp: "N",
         src: "p", pr: 0, to: 180, vu: 0, sec: "h", fu: 0 },
  s: [],                      // sondes : {n: nom, p: préfixe MQTT, e: 1/0}
  d: ["0600-2200C", "0600-2200C", "0600-2200C", "0600-2200C", "0600-2200C",
      "0700-2300C", "0700-2300C"],   // lundi..dimanche
  v: [],                      // mesures : {t, h, b, x, r, ts}
  out: { on: false, eff: "", sp: null, T: null, why: "démarrage", sw: 0, fb: false }
};
var subs = [];
// Historique : un point toutes les 15 min + à chaque commutation (~24 h glissantes)
// Format d'un point : "minuteUnix,Tref*10,consigne*10,marche,t1*10,t2*10"
// NB : 96 points maxi et publication en un seul JSON.stringify -> mémoire maîtrisée
var HN = 96, H = [], hi = 0;
var CFG_KEYS = ["m", "sc", "sn", "sv", "sf", "h", "hp", "src", "pr", "to", "vu", "sec", "fu"];
var lastPub = "";

function now() {
  var u = Shelly.getComponentStatus("sys").unixtime;
  return u ? u : 0;
}

// ---------- Mémoire (KVS), écritures en file ----------
// NB : le moteur JS du Shelly n'a pas shift/pop/splice/substr -> on s'en passe.
var Q = [], qi = 0, busy = false;
function save(k, v) { Q.push([k, v]); pump(); }
function pump() {
  if (busy) return;
  if (qi >= Q.length) { Q = []; qi = 0; return; }
  busy = true;
  var it = Q[qi]; qi++;
  Shelly.call("KVS.Set", { key: it[0], value: it[1] }, function () { busy = false; pump(); });
}
function saveCfg() { save("pac_cfg", JSON.stringify(ST.cfg)); }
function saveSensor(i) { save("pac_s" + i, ST.s[i] ? JSON.stringify(ST.s[i]) : ""); }
function saveDay(i) { save("pac_d" + i, ST.d[i]); }

var KEYS = ["pac_cfg", "pac_s0", "pac_s1", "pac_s2", "pac_s3",
            "pac_d0", "pac_d1", "pac_d2", "pac_d3", "pac_d4", "pac_d5", "pac_d6"];
function loadAll(i) {
  if (i >= KEYS.length) { start(); return; }
  Shelly.call("KVS.Get", { key: KEYS[i] }, function (r, err) {
    if (!err && r && typeof r.value === "string") apply(KEYS[i], r.value);
    loadAll(i + 1);
  });
}
function apply(k, val) {
  try {
    if (k === "pac_cfg") {
      var c = JSON.parse(val);
      for (var j = 0; j < CFG_KEYS.length; j++) if (c[CFG_KEYS[j]] !== undefined) ST.cfg[CFG_KEYS[j]] = c[CFG_KEYS[j]];
    } else if (k.slice(0, 5) === "pac_s") {
      if (val.length > 2) ST.s[+k.slice(5)] = JSON.parse(val);
    } else if (k.slice(0, 5) === "pac_d") {
      ST.d[+k.slice(5)] = val;
    }
  } catch (e) { print("KVS illisible " + k); }
}

// ---------- Heure locale et programme ----------
function localInfo() {
  var sys = Shelly.getComponentStatus("sys");
  if (!sys.unixtime || !sys.time) return null;
  var p = sys.time.split(":");
  var lm = (+p[0]) * 60 + (+p[1]);
  var um = Math.floor((sys.unixtime % 86400) / 60);
  var off = lm - um;
  if (off > 720) off -= 1440;
  if (off < -720) off += 1440;
  var lt = sys.unixtime + off * 60;
  return { min: lm, day: (Math.floor(lt / 86400) + 3) % 7 };   // 0 = lundi
}

function schedLetter(day, min) {
  var str = ST.d[day] || "";
  var pl = str.split(";");
  for (var i = 0; i < pl.length; i++) {
    var x = pl[i];
    if (x.length < 10) continue;
    var a = (+x.slice(0, 2)) * 60 + (+x.slice(2, 4));
    var b = (+x.slice(5, 7)) * 60 + (+x.slice(7, 9));
    var inside = a < b ? (min >= a && min < b) : (min >= a || min < b);
    if (inside) return x.slice(9, 10);
  }
  return ST.cfg.hp;
}

// ---------- Température de référence ----------
function fresh(i, t) {
  var s = ST.s[i], v = ST.v[i];
  return s && s.e && v && v.tt && (t - v.tt) < ST.cfg.to * 60 && typeof v.t === "number";
}
function refTemp(t) {
  var c = ST.cfg, i, n = 0, sum = 0;
  if (c.src === "avg") {
    for (i = 0; i < ST.s.length; i++) if (fresh(i, t)) { sum += ST.v[i].t; n++; }
    return n ? { T: Math.round(sum / n * 10) / 10, fb: false } : null;
  }
  if (fresh(c.pr, t)) return { T: ST.v[c.pr].t, fb: false };
  for (i = 0; i < ST.s.length; i++) if (fresh(i, t)) return { T: ST.v[i].t, fb: true };
  return null;
}

// ---------- Régulation ----------
function regulate() {
  var c = ST.cfg, t = now(), L = localInfo(), switched = false;
  var m = c.m;
  if (m === "vac" && c.vu && t && t > c.vu) { c.m = "auto"; c.vu = 0; saveCfg(); m = "auto"; }
  if (m === "fo" && c.fu && t && t > c.fu) { c.m = "auto"; c.fu = 0; saveCfg(); m = "auto"; }
  var eff = m === "fo" ? "force" : m;
  if (m === "auto") {
    if (!L) eff = "nuit";
    else {
      var l = schedLetter(L.day, L.min);
      eff = l === "C" ? "chaud" : (l === "O" ? "off" : "nuit");
    }
  }
  var sp = (eff === "chaud" || eff === "force") ? c.sc : eff === "nuit" ? c.sn : eff === "vac" ? c.sv : c.sf;
  var R = refTemp(t);
  var on = ST.out.on, why;
  if (m === "fo") {
    on = true; why = "marche forcée";
  } else if (!R) {
    // Sondes muettes : secours horaire (la PAC suit les plages Chaud du programme,
    // sa propre régulation FX05 limite la température d'eau) ou arrêt.
    if (c.sec === "h") { on = eff === "chaud"; why = on ? "secours horaire (sondes muettes)" : "sondes muettes, hors plage Chaud"; }
    else { on = false; why = "aucune sonde à jour"; }
  } else if (R.T < sp - c.h) {
    on = true; why = "sous la consigne";
  } else if (R.T >= sp) {
    on = false; why = "consigne atteinte";
  } else {
    why = on ? "montée en température" : "dans l'écart";
  }
  var relay = Shelly.getComponentStatus("switch:0").output;
  if (on !== relay) {
    var tooSoon = ST.out.sw && t && (t - ST.out.sw) < MIN_CYCLE;
    if (!tooSoon) {
      Shelly.call("Switch.Set", { id: 0, on: on });
      ST.out.sw = t;
      switched = true;
    } else {
      on = relay; why = "anti-court-cycle";
    }
  }
  ST.out.on = on; ST.out.eff = eff; ST.out.sp = sp;
  ST.out.T = R ? R.T : null; ST.out.fb = R ? R.fb : false; ST.out.why = why;
  if (switched) { histAdd(); histPublish(); }
}

function t10(x) { return typeof x === "number" ? "" + Math.round(x * 10) : ""; }
function histAdd() {
  var t = now();
  if (!t) return;
  var o = ST.out;
  var line = Math.floor(t / 60) + "," + t10(o.T) + "," + t10(o.sp) + "," + (o.on ? 1 : 0);
  for (var i = 0; i < 2; i++) line += "," + (ST.v[i] ? t10(ST.v[i].t) : "");
  H[hi % HN] = line;
  hi++;
}
function histPublish() {
  if (!MQTT.isConnected()) return;
  var st = Shelly.getComponentStatus("script:1");
  if (st && st.mem_free < 6000) { print("mémoire basse, historique non publié"); return; }
  // tableau circulaire publié tel quel : i = position du point le plus ancien
  MQTT.publish(PFX + "/hist", JSON.stringify({ i: hi < HN ? 0 : hi % HN, h: H }), 0, true);
}

// ---------- Publication de l'état ----------
function publish(force) {
  if (!MQTT.isConnected()) return;
  var body = JSON.stringify({ cfg: ST.cfg, s: ST.s, d: ST.d, v: ST.v, out: ST.out });
  if (!force && body === lastPub) return;
  lastPub = body;
  MQTT.publish(PFX + "/state", JSON.stringify({ ts: now(), cfg: ST.cfg, s: ST.s, d: ST.d,
    v: ST.v, out: ST.out }), 1, true);
}

// ---------- Sondes ----------
function setVal(i, k, val) {
  if (!ST.v[i]) ST.v[i] = {};
  ST.v[i][k] = val;
  ST.v[i].ts = now();                       // dernier message reçu de la sonde
  if (k === "t") ST.v[i].tt = now();        // dernière mesure de température
}
// Applique un objet d'état Shelly (composant -> valeurs) à la sonde i
function applyComp(i, name, j) {
  if (!j) return;
  if (name === "temperature:0" && typeof j.tC === "number") setVal(i, "t", j.tC);
  else if (name === "humidity:0" && typeof j.rh === "number") setVal(i, "h", j.rh);
  else if (name === "devicepower:0") {
    if (j.battery) setVal(i, "b", j.battery.percent);
    if (j.external) setVal(i, "x", j.external.present ? 1 : 0);
  } else if (name === "wifi" && typeof j.rssi === "number") setVal(i, "r", j.rssi);
}
var COMPS = ["temperature:0", "humidity:0", "devicepower:0", "wifi"];
function onSensorMsg(topic, msg, i) {
  var j, k, p = ST.s[i] ? ST.s[i].p : "";
  try { j = JSON.parse(msg); } catch (e) { return; }
  var rest = topic.slice(p.length + 1);
  if (rest.indexOf("status/") === 0) applyComp(i, rest.slice(7), j);
  else if (rest === "events/rpc" && j && j.params) {
    // NotifyStatus / NotifyFullStatus : plusieurs composants d'un coup
    for (k = 0; k < COMPS.length; k++) applyComp(i, COMPS[k], j.params[COMPS[k]]);
  } else return;
  regulate(); publish(false);
}
function has(arr, x) { for (var i = 0; i < arr.length; i++) if (arr[i] === x) return true; return false; }
function cleanPfx(p) {
  var o = "", c;
  p = p ? "" + p : "";
  for (var i = 0; i < p.length; i++) { c = p.slice(i, i + 1); if (c !== " " && c !== "#" && c !== "+" && c !== "/") o += c; }
  return o;
}
function resubscribe() {
  // Les jokers (#, +) ne fonctionnent pas dans les scripts Shelly : sujets exacts.
  // Limite du Shelly : 10 abonnements par script -> 4 par sonde + la commande.
  // On ne touche qu'aux sujets qui changent (se réabonner au même sujet fait planter).
  var parts = ["status/temperature:0", "status/humidity:0", "status/devicepower:0", "events/rpc"];
  var want = [], i, k;
  for (i = 0; i < ST.s.length && i < 2; i++) {
    if (!ST.s[i]) continue;
    ST.s[i].p = cleanPfx(ST.s[i].p);
    if (!ST.s[i].p) continue;
    for (k = 0; k < parts.length; k++) want.push([ST.s[i].p + "/" + parts[k], i]);
  }
  var keep = [];
  for (i = 0; i < subs.length; i++) {
    var still = false;
    for (k = 0; k < want.length; k++) if (want[k][0] === subs[i]) still = true;
    if (still) keep.push(subs[i]);
    else { try { MQTT.unsubscribe(subs[i]); } catch (e) { print("unsub " + subs[i]); } }
  }
  subs = keep;
  for (k = 0; k < want.length; k++) {
    if (has(subs, want[k][0])) continue;
    try { MQTT.subscribe(want[k][0], onSensorMsg, want[k][1]); subs.push(want[k][0]); }
    catch (e) { print("sub refusé : " + want[k][0]); }
  }
}

// Voie locale fiable : la sonde écrit sa température dans un nombre virtuel du relais
// (action URL de la sonde : http://IP_RELAIS/rpc/Number.Set?id=200&value=${ev.tC}
//  -> id=200 pour la sonde 1, id=201 pour la sonde 2)
Shelly.addStatusHandler(function (e) {
  if (!e || !e.delta || typeof e.delta.value !== "number") return;
  var n = e.component === "number:200" ? 0 : (e.component === "number:201" ? 1 : -1);
  if (n < 0) return;
  setVal(n, "t", e.delta.value);
  regulate(); publish(false);
});

// Secours local : action HTTP envoyée par la sonde H&T elle-même
HTTPServer.registerEndpoint("sonde", function (req, res) {
  var q = {}, a = (req.query || "").split("&");
  for (var i = 0; i < a.length; i++) { var kv = a[i].split("="); q[kv[0]] = kv[1]; }
  var n = +q.n;
  if (n >= 0 && n < 4 && q.t !== undefined) {
    setVal(n, "t", +q.t);
    if (q.h !== undefined) setVal(n, "h", +q.h);
    regulate(); publish(false);
    res.code = 200; res.body = "ok";
  } else { res.code = 400; res.body = "n et t requis"; }
  res.send();
});

// ---------- Commandes venant de l'appli ----------
function onCmd(topic, msg) {
  var c, i;
  try { c = JSON.parse(msg); } catch (e) { return; }
  if (c.cfg) {
    for (i = 0; i < CFG_KEYS.length; i++) {
      var k = CFG_KEYS[i];
      if (c.cfg[k] !== undefined) ST.cfg[k] = c.cfg[k];
    }
    saveCfg();
  }
  if (c.s) {
    var ns = [];
    for (i = 0; i < 4; i++) {
      if (c.s[i]) ns.push({ n: c.s[i].n, p: c.s[i].p, e: c.s[i].e ? 1 : 0 });
    }
    ST.s = ns;
    for (i = 0; i < 4; i++) saveSensor(i);
    ST.v = [];
    resubscribe();
  }
  if (c.d) {
    for (i = 0; i < 7; i++) if (typeof c.d[i] === "string" && c.d[i] !== ST.d[i]) { ST.d[i] = c.d[i]; saveDay(i); }
  }
  regulate(); publish(true);
}

function start() {
  print("Thermostat PAC démarré");
  MQTT.subscribe(PFX + "/cmd", onCmd);
  resubscribe();
  MQTT.setConnectHandler(function () { publish(true); });
  regulate(); publish(true);
  Timer.set(LOOP_MS, true, function () { regulate(); publish(false); });
  Timer.set(600000, true, function () { publish(true); });
  Timer.set(900000, true, function () { histAdd(); histPublish(); });
  Timer.set(90000, false, function () { histAdd(); histPublish(); });
}

loadAll(0);
