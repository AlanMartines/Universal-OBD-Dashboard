-- Correções do percurso estimado sem GPS (túnel, garagem). Quando o GPS volta, o app corrige os pontos
-- estimados do trecho no banco dele e manda a mesma correção ao painel (POST /api/v1/track-corrections).
-- Cada correção é identificada pelo aparelho, pela viagem do app (trip_id das amostras) e pelo intervalo:
-- a chave única impede deslocar duas vezes quando o app reenvia depois de uma falha de rede.
-- A limpeza apaga a linha junto com as amostras do intervalo (retenção da telemetria).
CREATE TABLE track_corrections (
    device_id   uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    trip_id     bigint NOT NULL,
    from_ms     bigint NOT NULL,
    to_ms       bigint NOT NULL CHECK (to_ms > from_ms),
    knots       integer NOT NULL,
    samples     integer NOT NULL,   -- amostras deslocadas quando a correção chegou
    applied_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, trip_id, from_ms, to_ms)
);
