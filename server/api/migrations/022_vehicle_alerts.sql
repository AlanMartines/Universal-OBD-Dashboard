-- Alertas do carro por e-mail (falha nova, superaquecimento, bateria fraca, manutenção vencida, aparelho calado),
-- avaliados pelo worker e postos na mesma fila do mailer. Cada pessoa desliga os tipos que não quer (Meus Dados).
ALTER TABLE users ADD COLUMN vehicle_alerts_off text[] NOT NULL DEFAULT '{}';

-- O que já foi avisado, para não repetir: um registro por veículo, tipo e chave (o código da falha, a viagem, o item
-- da manutenção, o período calado...). Some com o veículo.
CREATE TABLE vehicle_alerts_sent (
    device_id  uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    kind       text NOT NULL,
    key        text NOT NULL,
    sent_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, kind, key)
);
