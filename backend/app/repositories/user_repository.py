"""Data access repository for User persistence operations."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.user import User


class UserRepository:
    """Encapsulates SQLAlchemy queries for User records."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_by_id(self, user_id: uuid.UUID) -> User | None:
        """Fetch a user by UUID primary key."""
        statement = select(User).where(User.id == user_id)
        return self.db.scalar(statement)

    def get_by_email(self, email: str) -> User | None:
        """Fetch a user by normalized lowercase email."""
        normalized = email.strip().lower()
        statement = select(User).where(User.email == normalized)
        return self.db.scalar(statement)

    def get_by_reset_token_hash(self, token_hash: str) -> User | None:
        """Fetch a user matching a SHA-256 password reset token hash."""
        statement = select(User).where(User.password_reset_token_hash == token_hash)
        return self.db.scalar(statement)

    def create(self, full_name: str, email: str, hashed_password: str) -> User:
        """Create and persist a new User record."""
        user = User(
            full_name=full_name,
            email=email.strip().lower(),
            hashed_password=hashed_password,
            is_active=True,
            is_verified=False,
        )
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

    def update_full_name(self, user: User, full_name: str) -> User:
        """Update permitted profile display name for a user."""
        user.full_name = full_name
        user.updated_at = datetime.now(timezone.utc)
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

    def set_password_reset_token(
        self,
        user: User,
        token_hash: str,
        expires_at: datetime,
    ) -> User:
        """Store hashed single-use password reset token and expiration."""
        user.password_reset_token_hash = token_hash
        user.password_reset_expires_at = expires_at
        user.updated_at = datetime.now(timezone.utc)
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

    def complete_password_reset(self, user: User, new_hashed_password: str) -> User:
        """Update password hash and clear single-use reset token fields."""
        user.hashed_password = new_hashed_password
        user.password_reset_token_hash = None
        user.password_reset_expires_at = None
        user.updated_at = datetime.now(timezone.utc)
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

