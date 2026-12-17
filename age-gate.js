/* ════════════════════════════════════════════════════════════
   VERIFICACIÓN DE EDAD (+18) — Firulais
   El servidor (server.js) inserta este script en el <head> de todas las
   páginas. Se carga antes del <body> para que no se alcance a ver el
   contenido antes de la pregunta.
   - "Sí" se recuerda por 30 días en localStorage ('firu_mayor_edad').
   - "No" muestra un mensaje y no deja pasar.
   ════════════════════════════════════════════════════════════ */
(function () {
  var KEY = 'firu_mayor_edad';
  var DIAS = 30;
  try {
    var ok = Number(localStorage.getItem(KEY) || 0);
    if (ok && Date.now() - ok < DIAS * 864e5) return; // ya confirmó
  } catch (e) { /* sin localStorage: se pregunta igual */ }

  var root = document.documentElement;
  root.classList.add('ag-lock');

  var css = [
    "@font-face{font-family:'BobbyJones';src:url('/BobbyJones.woff2') format('woff2'),url('/BobbyJones.woff') format('woff');font-display:swap}",
    "html.ag-lock,html.ag-lock body{overflow:hidden!important}",
    "html.ag-lock body>*:not(#ageGate){visibility:hidden}",
    "#ageGate{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:20px;",
    "background:#FEE04A;font-family:'Barlow Condensed',system-ui,sans-serif;color:#111;overflow:auto}",
    "#ageGate::before{content:'';position:fixed;inset:0;pointer-events:none;background-image:radial-gradient(circle,rgba(202,23,32,.13) 1.6px,transparent 1.6px);background-size:28px 28px}",
    "#ageGate .ag-card{position:relative;width:min(520px,100%);background:#F4E6E2;border:4px solid #111;border-radius:22px;box-shadow:10px 10px 0 #111;",
    "padding:92px 30px 26px;text-align:center;animation:agIn .5s cubic-bezier(.2,.8,.3,1.25) both}",
    "#ageGate .ag-badge{position:absolute;top:-70px;left:50%;width:150px;height:150px;margin-left:-75px;border-radius:50%;background:#CA1720;",
    "border:4px solid #111;box-shadow:6px 6px 0 #111;display:grid;place-items:center;overflow:hidden;animation:agWig 3s ease-in-out infinite}",
    "#ageGate .ag-badge img{width:118%;height:auto;margin-top:18px}",
    "#ageGate .ag-tag{display:inline-block;font-weight:800;font-size:13px;letter-spacing:4px;text-transform:uppercase;color:#007078;margin-bottom:6px}",
    "#ageGate h2{font-family:'BobbyJones','Bebas Neue',sans-serif;font-weight:normal;font-size:clamp(40px,9vw,58px);line-height:1.04;color:#CA1720;margin:0 0 12px;letter-spacing:1px}",
    "#ageGate h2 span{display:inline-block;background:#111;color:#FEE04A;padding:2px 12px 0;border-radius:10px;transform:rotate(-3deg)}",
    "#ageGate p.ag-sub{font-size:18px;line-height:1.4;margin:0 0 22px}",
    "#ageGate .ag-btns{display:flex;gap:12px;justify-content:center;flex-wrap:wrap}",
    "#ageGate button{font-family:'BobbyJones','Bebas Neue',sans-serif;font-size:21px;letter-spacing:2px;cursor:pointer;border:4px solid #111;border-radius:999px;",
    "padding:14px 22px;white-space:nowrap;box-shadow:5px 5px 0 #111;transition:transform .12s,box-shadow .12s;flex:1 1 190px}",
    "#ageGate button:hover{transform:translate(-2px,-2px);box-shadow:7px 7px 0 #111}",
    "#ageGate button:focus-visible{outline:4px solid #007078;outline-offset:3px}",
    "#ageGate .ag-yes{background:#CA1720;color:#FEE04A}",
    "#ageGate .ag-no{background:#fff;color:#111}",
    "#ageGate .ag-legal{margin:20px 0 0;font-size:12.5px;line-height:1.4;opacity:.65}",
    "#ageGate .ag-nope{display:none}",
    "#ageGate.no .ag-ask{display:none}#ageGate.no .ag-nope{display:block}",
    "#ageGate.no .ag-badge{animation:none;transform:rotate(-8deg)}",
    "#ageGate .ag-back{background:transparent;border:none;box-shadow:none;font-family:'Barlow Condensed',sans-serif;font-weight:800;font-size:15px;letter-spacing:1px;",
    "text-decoration:underline;padding:8px;flex:none;margin-top:6px;color:#007078}",
    "#ageGate .ag-back:hover{transform:none;box-shadow:none}",
    "#ageGate.bye{animation:agOut .35s ease forwards}",
    "@keyframes agIn{from{opacity:0;transform:translateY(30px) rotate(-2deg) scale(.96)}to{opacity:1;transform:none}}",
    "@keyframes agOut{to{opacity:0;visibility:hidden}}",
    "@keyframes agWig{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}",
    "@media (max-width:480px){#ageGate .ag-card{padding:84px 20px 22px}#ageGate p.ag-sub{font-size:16px}#ageGate button{font-size:19px}}",
    "@media (prefers-reduced-motion:reduce){#ageGate .ag-card,#ageGate .ag-badge{animation:none}}"
  ].join('');
  var st = document.createElement('style');
  st.id = 'ageGateCss';
  st.textContent = css;
  (document.head || root).appendChild(st);

  function montar() {
    if (document.getElementById('ageGate')) return;
    var g = document.createElement('div');
    g.id = 'ageGate';
    g.setAttribute('role', 'dialog');
    g.setAttribute('aria-modal', 'true');
    g.setAttribute('aria-labelledby', 'agTitle');
    g.setAttribute('tabindex', '-1');
    g.style.outline = 'none';
    g.innerHTML =
      '<div class="ag-card">' +
        '<div class="ag-badge" aria-hidden="true"><img src="/perroo.png" alt=""></div>' +
        '<div class="ag-ask">' +
          '<span class="ag-tag">Firulais · Craft Mix</span>' +
          '<h2 id="agTitle">¿ERES MAYOR<br>DE <span>18</span> AÑOS?</h2>' +
          '<p class="ag-sub">Firulais es cerveza 🍋🧂. ¿Quieres entrar a la manada? Tienes que ser mayor de edad.</p>' +
          '<div class="ag-btns">' +
            '<button type="button" class="ag-yes">SÍ, SOY MAYOR</button>' +
            '<button type="button" class="ag-no">NO, SOY MENOR</button>' +
          '</div>' +
          '<p class="ag-legal">Al ingresar declaras ser mayor de 18 años. Prohibida la venta de alcohol a menores de 18 años. Bebe con moderación.</p>' +
        '</div>' +
        '<div class="ag-nope" aria-live="polite">' +
          '<span class="ag-tag">Todavía no, cachorro</span>' +
          '<h2>¡GUAU!<br>AÚN NO PUEDES PASAR</h2>' +
          '<p class="ag-sub">Este sitio es solo para mayores de 18 años. Vuelve cuando seas grande, ¡aquí te esperamos! 🐶</p>' +
          '<button type="button" class="ag-back">Me equivoqué, soy mayor de edad</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(g);

    var yes = g.querySelector('.ag-yes');
    yes.addEventListener('click', function () {
      try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
      g.classList.add('bye');
      root.classList.remove('ag-lock');
      setTimeout(function () { g.remove(); }, 400);
    });
    g.querySelector('.ag-no').addEventListener('click', function () {
      g.classList.add('no');
      g.querySelector('.ag-back').focus();
    });
    g.querySelector('.ag-back').addEventListener('click', function () {
      g.classList.remove('no');
      yes.focus();
    });
    // Mantener el foco dentro del cuadro
    g.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var f = [].slice.call(g.querySelectorAll('button')).filter(function (b) { return b.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    g.focus({ preventScroll: true });
  }
  if (document.body) montar();
  else document.addEventListener('DOMContentLoaded', montar);
})();
