// Historique de la PAC : un resume par jour, garde dans le relais. Observe seulement, ne commande rien.
// Cases ph0 a ph7 (10 jours chacune) : "jour,marche,dont creuses,demarrages,observe;" en minutes.
var P = "flo-pac/jp/", D = null, B = "", L = 0, E = false, W = 0, attend = false;
function ajoute(x) { return x[0] + "," + Math.round(x[1] / 60) + "," + Math.round(x[2] / 60) + "," + x[3] + "," + Math.round(x[4] / 60) + ";"; }
function range(t) {
  var i = Math.floor(D[0] / 10) % 8, v = B + ajoute(D);
  Shelly.call("KVS.Set", { key: "ph" + i, value: v });
  if (MQTT.isConnected()) MQTT.publish(P + i, v, 1, true);
  W = t;
}
function charge(j) {
  attend = true;
  Shelly.call("KVS.Get", { key: "ph" + Math.floor(j / 10) % 8 }, function (r, e) {
    var d = [j, 0, 0, 0, 0], b = "", l, i, x;
    if (e && e !== -105 && e !== 404) { attend = false; return; }
    if (r && r.value) {
      l = r.value.split(";");
      for (i = 0; i < l.length; i++) {
        x = l[i].split(",");
        if (x.length < 5 || Math.floor(+x[0] / 10) !== Math.floor(j / 10)) continue;
        if (+x[0] === j) d = [j, +x[1] * 60, +x[2] * 60, +x[3], +x[4] * 60]; else b += l[i] + ";";
      }
    }
    D = d; B = b; attend = false;
  });
}
function passe() {
  var s = Shelly.getComponentStatus("sys"), t = s.unixtime, on = Shelly.getComponentStatus("switch:0").output;
  if (!t || !s.time) return;
  var p = s.time.split(":"), o = +p[0] * 60 + +p[1] - Math.floor((t % 86400) / 60);
  if (o > 720) o -= 1440; if (o < -720) o += 1440;
  var j = Math.floor((t + o * 60) / 86400), h = +p[0], dt = t - L;
  if (!D) { if (!attend) charge(j); L = t; E = on; return; }
  if (L && dt > 0 && dt <= 90) {
    D[4] += dt;
    if (E) { D[1] += dt; if (h >= 22 || h < 6) D[2] += dt; }
  }
  if (on && !E) D[3]++;
  var arret = E && !on; L = t; E = on;
  if (j !== D[0]) {
    range(t);
    if (Math.floor(j / 10) === Math.floor(D[0] / 10)) B += ajoute(D); else B = "";
    D = [j, 0, 0, 0, 0];
  } else if (arret || t - W >= 3600) range(t);
}
Shelly.addStatusHandler(function (e) { if (e && e.component === "switch:0" && e.delta && e.delta.output !== undefined) passe(); });
Timer.set(30000, true, passe);
passe();
