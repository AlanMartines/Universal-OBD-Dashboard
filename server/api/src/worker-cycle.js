// Volta periódica do worker: resumos (saúde por dia, viagens e pré-diagnóstico) e, por último, a limpeza.

/** Dias refeitos a cada volta depois que tudo já foi resumido uma vez (o de hoje muda a cada hora). */
export const RECENT_DAYS = 3;

/**
 * Monta a volta. `steps` é uma lista de [nome, função(dias)], feita em ordem; a falha de uma etapa não impede as
 * outras, mas a limpeza (`purge`) só roda quando todas deram certo, para nenhuma amostra sair sem resumo.
 * Cada etapa começa pelo período inteiro (`fullDays`) e volta a ele depois de uma falha.
 * @return função que faz uma volta e devolve se tudo deu certo
 */
export function createCycle({ steps, purge, fullDays, onError }) {
  const days = new Map(steps.map(([name]) => [name, fullDays]));
  return async () => {
    let ok = true;
    for (const [name, run] of steps) {
      try {
        await run(days.get(name));
        days.set(name, RECENT_DAYS);
      } catch (error) {
        ok = false;
        days.set(name, fullDays);
        onError(name, error);
      }
    }
    if (!ok) return false;
    try {
      await purge();
    } catch (error) {
      onError('limpeza', error);
      return false;
    }
    return true;
  };
}
