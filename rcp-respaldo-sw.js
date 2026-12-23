/* Service worker de respaldo de envíos. Una sola tarea: cuando el navegador avisa que volvió la conexión (Background Sync), reenvía al sistema
   los pedidos que la página dejó guardados y no se pudieron mandar, aunque la persona ya haya cerrado la página.
   No guarda páginas ni interviene en ninguna otra petición (no tiene «fetch»). Para sacarlo: reemplazar este archivo por uno que ejecute
   self.registration.unregister() en «activate». Mismo contrato de siempre: POST de texto plano a /api/publico con el mismo «envio». */
var BD = 'rcp_respaldo', VENCE = 7 * 86400000;

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('sync', function (e) { if (e.tag === 'rcp-envios') e.waitUntil(reenviar()); });

function abrir() {
  return new Promise(function (ok, no) {
    var q = indexedDB.open(BD, 1);
    q.onupgradeneeded = function () { q.result.createObjectStore('cola', { keyPath: 'envio' }); q.result.createObjectStore('entregados', { keyPath: 'envio' }); };
    q.onsuccess = function () { ok(q.result); }; q.onerror = function () { no(q.error); };
  });
}
function todo(bd, tabla) {
  return new Promise(function (ok, no) { var r = bd.transaction(tabla, 'readonly').objectStore(tabla).getAll(); r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; });
}
function cambiar(bd, tabla, hacer) {
  return new Promise(function (ok, no) { var t = bd.transaction(tabla, 'readwrite'); hacer(t.objectStore(tabla)); t.oncomplete = ok; t.onerror = t.onabort = function () { no(t.error); }; });
}
function direccionValida(u) {
  try { var x = new URL(u); return x.protocol === 'https:' && x.pathname === '/api/publico'; } catch (e) { return false; }
}

function reenviar() {
  return abrir().then(function (bd) {
    return todo(bd, 'cola').then(function (items) {
      var falla = false;
      return Promise.all(items.map(function (x) {
        if (Date.now() - x.desde > VENCE || !direccionValida(x.url)) return cambiar(bd, 'cola', function (s) { s.delete(x.envio); });
        var d; try { d = JSON.parse(x.texto); d.reintento = true; } catch (e) { return cambiar(bd, 'cola', function (s) { s.delete(x.envio); }); }
        return fetch(x.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(d), keepalive: true }).then(function (r) {
          if (!r.ok) throw new Error('http ' + r.status);
          return r.json();
        }).then(function (j) {
          if (!j.ok && /demasiados/.test(j.error || '')) throw new Error('limite');
          // Se anota como entregado para que la página, al abrirse, no lo vuelva a mandar.
          return cambiar(bd, 'entregados', function (s) { s.put({ envio: x.envio, desde: Date.now() }); })
            .then(function () { return cambiar(bd, 'cola', function (s) { s.delete(x.envio); }); });
        }).catch(function () { falla = true; });
      })).then(function () {
        return todo(bd, 'entregados').then(function (l) {
          return cambiar(bd, 'entregados', function (s) { l.forEach(function (y) { if (Date.now() - y.desde > VENCE) s.delete(y.envio); }); });
        });
      }).then(function () { bd.close(); if (falla) throw new Error('quedan pedidos sin enviar'); });   // el navegador vuelve a intentarlo solo
    });
  });
}
