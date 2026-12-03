-- Documentos do carro (licenciamento, IPVA, seguro, CNH) na mesma lista da manutenção do app, separados pelo
-- tipo. Vencem só pela data. São dados pessoais: o painel não os mostra ao mecânico (mesma regra da localização).
ALTER TABLE maintenance_items ADD COLUMN kind text NOT NULL DEFAULT 'service' CHECK (kind IN ('service', 'document'));
