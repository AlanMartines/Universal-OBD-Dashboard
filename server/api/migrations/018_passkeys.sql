-- Passkeys (WebAuthn): entrar e confirmar a senha com a digital, o rosto ou o PIN do aparelho.
-- Só a chave pública fica no servidor; a privada nunca sai do aparelho (ou do gerenciador de senhas).
CREATE TABLE passkeys (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    credential_id text NOT NULL UNIQUE,          -- base64url, como o navegador manda
    public_key    bytea NOT NULL,                -- COSE
    counter       bigint NOT NULL DEFAULT 0,
    transports    text[] NOT NULL DEFAULT '{}',
    name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    backed_up     boolean NOT NULL DEFAULT false, -- sincronizada (ex.: Gerenciador de senhas do Google, iCloud)
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at  timestamptz
);
CREATE INDEX passkeys_user ON passkeys (user_id);

-- Desafio de uso único de cada cerimônia (cadastrar, entrar, confirmar a senha), válido por 5 minutos.
CREATE TABLE webauthn_challenges (
    token_hash bytea PRIMARY KEY,
    user_id    uuid REFERENCES users (id) ON DELETE CASCADE, -- vazio no login: ainda não se sabe quem é
    purpose    text NOT NULL CHECK (purpose IN ('register', 'login', 'reauth')),
    challenge  text NOT NULL,
    expires_at timestamptz NOT NULL
);
