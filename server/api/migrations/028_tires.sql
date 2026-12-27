-- Pressão dos pneus (sensores TPMS de bico lidos pelo app; src/tires.js). O aparelho guarda o último retrato (no máximo
-- 1×/min, como o computador de bordo) e cada dia guarda, por roda, a menor e a maior pressão a frio (corrigida a 20 °C)
-- e a maior temperatura. Nunca o endereço dos sensores: só a roda.
ALTER TABLE devices ADD COLUMN tires jsonb;
ALTER TABLE devices ADD COLUMN tires_at timestamptz;

CREATE TABLE tire_days (
    device_id   uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    day         date NOT NULL,
    pos         text NOT NULL CHECK (pos IN ('FL', 'FR', 'RL', 'RR')),
    min_kpa     double precision NOT NULL CHECK (min_kpa BETWEEN -20 AND 1000),
    max_kpa     double precision NOT NULL CHECK (max_kpa BETWEEN -20 AND 1000),
    max_temp_c  double precision CHECK (max_temp_c IS NULL OR max_temp_c BETWEEN -40 AND 130),
    PRIMARY KEY (device_id, day, pos)
);
