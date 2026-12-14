"""Schema changes that `Base.metadata.create_all` can't make.

create_all only creates missing tables; it never adds a column to a table
that already exists. Each step here is idempotent, so it is safe to run on
every startup.
"""

from sqlalchemy import Engine, text

POSTGRES_STEPS = [
    # Conversations are tied to the platform user that owns them.
    "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS owner_id VARCHAR",
    "CREATE INDEX IF NOT EXISTS ix_conversations_owner_id ON conversations (owner_id)",
    # Random public ids: the integer id stays internal (foreign keys), clients only see this.
    "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS public_id VARCHAR(36)",
    "UPDATE conversations SET public_id = gen_random_uuid()::text WHERE public_id IS NULL",
    "ALTER TABLE conversations ALTER COLUMN public_id SET NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS ix_conversations_public_id ON conversations (public_id)",
]


def upgrade(engine: Engine) -> None:
    if engine.dialect.name != "postgresql":
        return  # other databases (tests) are created fresh by create_all
    with engine.begin() as conn:
        for step in POSTGRES_STEPS:
            conn.execute(text(step))
