-- Zona de privacidade (Meus Dados): até 3 círculos [{name, lat, lon, radiusM}] em que o painel não mostra o percurso.
-- Guardada no dono da conta: vale para todos os veículos dele e para quem os vê. Aplicada na leitura (o histórico fica inteiro).
ALTER TABLE users ADD COLUMN privacy_zones jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(privacy_zones) = 'array' AND jsonb_array_length(privacy_zones) <= 3);
