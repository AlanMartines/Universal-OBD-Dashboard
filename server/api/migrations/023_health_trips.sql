-- Pré-diagnóstico por viagem: o valor e a marca (normal, fora do normal, grave) de cada checagem do app, mandados de
-- vez em quando nas amostras (métricas ht.*, hv.*, hf.*) e fechados aqui pelo worker antes da limpeza das amostras.
-- O painel decide o estado de cada parte com as mesmas regras do app (health-rules.json) e compara o longo prazo
-- (desgaste lento). Fica guardado enquanto o veículo existir.
CREATE TABLE health_trips (
    device_id  uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    trip_id    bigint NOT NULL,
    check_id   text NOT NULL,
    at         timestamptz NOT NULL,
    value      double precision NOT NULL,
    flagged    boolean NOT NULL,
    severe     boolean NOT NULL,
    PRIMARY KEY (device_id, trip_id, check_id)
);
CREATE INDEX health_trips_device_check_at_idx ON health_trips (device_id, check_id, at DESC);

-- Quando cada parte do pré-diagnóstico foi zerada no app (métricas hr.*): as viagens de antes deixam de contar.
CREATE TABLE health_resets (
    device_id  uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    subsystem  text NOT NULL,
    at         timestamptz NOT NULL,
    PRIMARY KEY (device_id, subsystem)
);
