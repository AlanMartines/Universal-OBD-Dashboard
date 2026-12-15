// Página do carro (/projeto/veiculos/<carro>): abre a aba do endereço (#mapa, #ligacao...) e mantém o endereço em dia
// ao trocar de aba, para o link poder ser compartilhado. Sem a aba no endereço, fica a primeira (Resumo).
(() => {
  const abrir = () => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    const botao = id && document.getElementById(`aba-${id}`);
    if (botao && window.bootstrap) window.bootstrap.Tab.getOrCreateInstance(botao).show();
  };
  document.querySelectorAll('.veiculo-abas [data-bs-toggle="tab"]').forEach((b) => {
    b.addEventListener('shown.bs.tab', () => {
      history.replaceState(null, '', `#${b.id.replace(/^aba-/, '')}`);
    });
  });
  window.addEventListener('hashchange', abrir);
  abrir();
})();
