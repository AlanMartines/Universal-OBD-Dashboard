-- Direção da viagem guardada junto do resumo (fica depois da limpeza das amostras): a nota de direção econômica
-- (a última que o app mandou, drive.*), os eventos bruscos (frenagem, aceleração e curva, com a posição) e as
-- corridas medidas (0 a 100 km/h, retomadas e a frenagem de 100 a 0). Ver src/driving.js.
ALTER TABLE trips ADD COLUMN driving jsonb;
