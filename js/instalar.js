/* Instalar a Área do Prestador como aplicativo (ícone na área de trabalho / tela inicial).
   Chrome e Edge (computador e Android) oferecem a instalação direta; no iPhone/iPad e nos
   navegadores sem instalação direta o botão mostra o passo a passo. Dentro do aplicativo já
   instalado o botão não aparece. */
(function(){
  'use strict';
  const noApp = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (noApp) return;

  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const celular = ios || /Android/i.test(ua);
  const rotulo = celular ? 'Instalar no celular' : 'Instalar na área de trabalho';
  let convite = null;                      // evento do navegador que abre a instalação direta
  const botoes = [];

  function criarBotao(classes){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = classes;
    b.textContent = rotulo;
    b.addEventListener('click', instalar);
    botoes.push(b);
    return b;
  }

  function sumirBotoes(){ botoes.forEach(b => { b.hidden = true; }); }

  function passos(){
    if (ios) return [
      'Abra este endereço no Safari.',
      'Toque no botão Compartilhar (o quadrado com a seta para cima).',
      'Escolha "Adicionar à Tela de Início" e confirme em "Adicionar".',
    ];
    if (celular) return [
      'Toque nos três pontinhos do navegador, no canto de cima.',
      'Escolha "Instalar aplicativo" ou "Adicionar à tela inicial".',
      'Confirme em "Instalar".',
    ];
    return [
      'Abra este endereço no Google Chrome ou no Microsoft Edge.',
      'Clique nos três pontinhos do navegador, no canto de cima à direita.',
      'No Chrome: "Transmitir, salvar e compartilhar" e depois "Instalar página como app". No Edge: "Aplicativos" e depois "Instalar este site como um aplicativo".',
      'Confirme em "Instalar". O ícone aparece na área de trabalho.',
    ];
  }

  function mostrarPassos(){
    const dlg = document.getElementById('dialogo');
    if (!dlg || !dlg.showModal){ alert(passos().join('\n')); return; }
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${rotulo}</h2>
        <p>A Área do Prestador fica com um ícone próprio e abre direto, sem digitar o endereço.</p>
        <ol class="passos-instalar">${passos().map(p => `<li>${p}</li>`).join('')}</ol>
        <div class="rodape-dialogo"><button class="botao primario" value="ok">Entendi</button></div>
      </form>`;
    dlg.showModal();
  }

  async function instalar(){
    if (!convite){ mostrarPassos(); return; }
    const c = convite;
    convite = null;
    c.prompt();
    try {
      const { outcome } = await c.userChoice;
      if (outcome === 'accepted') sumirBotoes();
    } catch (e) { /* a pessoa fechou a janela do navegador */ }
  }

  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); convite = e; });
  window.addEventListener('appinstalled', sumirBotoes);

  function montar(){
    const rodape = document.querySelector('.login-rodape');
    if (rodape) rodape.insertAdjacentElement('beforebegin', criarBotao('botao-instalar login-instalar'));
    const sair = document.getElementById('btn-senha');
    if (sair) sair.insertAdjacentElement('beforebegin', criarBotao('link topo-instalar'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar);
  else montar();
})();
