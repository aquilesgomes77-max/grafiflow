/* Orbia PWA — registro do service worker + convite discreto de instalação. */
(function () {
  "use strict";

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").catch(function () {
        /* sem service worker o site continua funcionando normalmente */
      });
    });
  }

  var CHAVE_DISPENSA = "orbia_instalar_dispensado";
  var jaInstalado =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  if (jaInstalado) return;

  try {
    if (localStorage.getItem(CHAVE_DISPENSA) === "1") return;
  } catch (e) { /* localStorage indisponível: segue sem lembrar */ }

  // Não atrapalhar o cliente pedindo na vitrine pública:
  // se a URL indica loja/pedido público, não mostra o convite.
  var params = new URLSearchParams(window.location.search);
  if (params.get("portal") === "cliente" || params.has("loja")) return;

  var promptEvento = null;
  var ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;

  function montarConvite(textoBotao, aoClicar) {
    if (document.getElementById("orbia-instalar")) return;
    var caixa = document.createElement("div");
    caixa.id = "orbia-instalar";
    caixa.className = "orbia-instalar";
    caixa.setAttribute("role", "complementary");
    caixa.setAttribute("aria-label", "Instalar o Orbia na tela inicial");

    var texto = document.createElement("span");
    texto.className = "orbia-instalar-texto";
    texto.textContent = "Use o Orbia como app, direto da tela inicial.";

    var botao = document.createElement("button");
    botao.type = "button";
    botao.className = "orbia-instalar-btn";
    botao.textContent = textoBotao;
    botao.addEventListener("click", aoClicar);

    var fechar = document.createElement("button");
    fechar.type = "button";
    fechar.className = "orbia-instalar-fechar";
    fechar.textContent = "Agora não";
    fechar.addEventListener("click", function () {
      try { localStorage.setItem(CHAVE_DISPENSA, "1"); } catch (e) {}
      caixa.remove();
    });

    caixa.appendChild(texto);
    caixa.appendChild(botao);
    caixa.appendChild(fechar);
    document.body.appendChild(caixa);
  }

  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    promptEvento = event;
    montarConvite("Instalar o Orbia", function () {
      if (!promptEvento) return;
      promptEvento.prompt();
      promptEvento.userChoice.then(function () {
        promptEvento = null;
        var caixa = document.getElementById("orbia-instalar");
        if (caixa) caixa.remove();
      });
    });
  });

  window.addEventListener("appinstalled", function () {
    var caixa = document.getElementById("orbia-instalar");
    if (caixa) caixa.remove();
  });

  if (ehIOS) {
    // iPhone/iPad não tem prompt automático: instrução manual discreta.
    window.addEventListener("load", function () {
      setTimeout(function () {
        montarConvite("Como instalar", function () {
          alert("Para instalar o Orbia no iPhone:\n\n1. Toque em Compartilhar (o quadrado com a seta para cima)\n2. Toque em \"Adicionar à Tela de Início\"\n3. Confirme em \"Adicionar\"");
        });
      }, 1500);
    });
  }
})();
