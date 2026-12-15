-- Avisos por local e horário (Meus Dados): até 5 círculos [{name, lat, lon, radiusM}] de onde o carro não deveria sair
-- e uma faixa de horário {from, to} (minutos do dia, hora de Brasília) em que ele não deveria andar. Guardados no dono
-- da conta, como a zona de privacidade: valem para todos os veículos dele. Os e-mails nunca levam a posição.
ALTER TABLE users ADD COLUMN alert_areas jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(alert_areas) = 'array' AND jsonb_array_length(alert_areas) <= 5);
ALTER TABLE users ADD COLUMN alert_quiet jsonb
    CHECK (alert_quiet IS NULL OR jsonb_typeof(alert_quiet) = 'object');
-- Quando as áreas ou o horário mudaram: só as leituras de depois disso contam (uma área nova não avisa as viagens de antes)
ALTER TABLE users ADD COLUMN alert_rules_at timestamptz;
