-- Viagens resumidas, guardadas além da limpeza das amostras (retenção de 90 dias): o worker fecha cada viagem aqui
-- antes de apagar as leituras, como o health_daily. O percurso fica simplificado (Douglas-Peucker, até
-- TRIP_ROUTE_MAX pontos), cada ponto [lon, lat, segundos desde 1970, velocidade, rotação]; vazio sem GPS.
CREATE TABLE trips (
    device_id    uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    trip_id      bigint NOT NULL,
    started      timestamptz NOT NULL,
    ended        timestamptz NOT NULL,
    samples      integer NOT NULL,
    km           double precision,
    liters       double precision,
    max_speed    double precision,
    max_coolant  double precision,
    dtcs         text[] NOT NULL DEFAULT '{}',
    route        jsonb,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, trip_id)
);
CREATE INDEX trips_device_started_idx ON trips (device_id, started DESC);
