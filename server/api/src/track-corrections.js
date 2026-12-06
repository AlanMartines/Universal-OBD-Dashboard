/*
 * Correção do percurso estimado sem GPS. O app estima a posição pela velocidade e pelo rumo enquanto o GPS
 * some; quando ele volta, sabe o erro acumulado e corrige os pontos do trecho. A correção é linear por
 * trechos: uma lista de nós [t_ms, dLat, dLon], crescentes em t, o primeiro no início do intervalo.
 * O ponto no instante t recebe o deslocamento interpolado entre os dois nós vizinhos; depois do último
 * nó, fica o deslocamento dele.
 */

/** No máximo tantas correções por pedido e tantos nós por correção. */
export const MAX_CORRECTIONS = 50;
export const MAX_KNOTS = 200;
/** Deslocamento máximo de um nó, em graus (~11 km): mais que isso não é erro de estimativa. */
export const MAX_OFFSET_DEG = 0.1;
/** Trecho sem GPS mais longo aceito (6 h). */
export const MAX_SPAN_MS = 6 * 60 * 60 * 1000;

/** Nós válidos: o primeiro em from_ms, crescentes em t e sem passar de to_ms. */
export function validKnots({ from_ms: from, to_ms: to, knots }) {
  if (!(to > from) || to - from > MAX_SPAN_MS) return false;
  if (!knots.length || knots[0][0] !== from) return false;
  for (let i = 1; i < knots.length; i += 1) {
    if (!(knots[i][0] > knots[i - 1][0])) return false;
  }
  return knots[knots.length - 1][0] <= to;
}

/** Deslocamento [dLat, dLon] no instante t (interpolação linear entre os nós vizinhos). */
export function offsetAt(knots, t) {
  if (t <= knots[0][0]) return [knots[0][1], knots[0][2]];
  for (let i = 1; i < knots.length; i += 1) {
    const [t1, lat1, lon1] = knots[i];
    if (t <= t1) {
      const [t0, lat0, lon0] = knots[i - 1];
      const k = (t - t0) / (t1 - t0);
      return [lat0 + (lat1 - lat0) * k, lon0 + (lon1 - lon0) * k];
    }
  }
  const last = knots[knots.length - 1];
  return [last[1], last[2]];
}
