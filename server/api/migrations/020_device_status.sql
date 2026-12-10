-- Saúde do adaptador de escuta (ESP32) e do app, mandada pelo app (POST /api/v1/device-status): versão do firmware,
-- motivo do último início, contadores, estado dos sensores, a última falha gravada pelo ESP32 (core dump) e os motivos
-- com que o Android fechou o app. Só o estado mais recente de cada aparelho (sem histórico); some com o aparelho.
CREATE TABLE device_status (
    device_id   uuid PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
    payload     jsonb NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now()
);
