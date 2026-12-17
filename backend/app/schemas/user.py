from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.core.enums import RoleName
from app.schemas.common import DepartmentOut, ORMModel, TeamBrief


def _password_strength(v: str) -> str:
    if len(v) < 8:
        raise ValueError("Password must be at least 8 characters")
    if not any(c.isdigit() for c in v) or not any(c.isalpha() for c in v):
        raise ValueError("Password must contain letters and numbers")
    return v


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    refresh_token: str | None = None
    user: "MeOut"


class RoleOut(ORMModel):
    id: int
    name: str
    description: str | None = None


class UserOut(ORMModel):
    id: int
    full_name: str
    email: str
    job_title: str | None = None
    phone: str | None = None
    department: DepartmentOut | None = None
    role: RoleOut
    is_active: bool
    is_available: bool
    last_login_at: datetime | None = None
    created_at: datetime
    assigned_ticket_count: int = 0
    active_ticket_count: int = 0
    teams: list[TeamBrief] = []
    skill_category_ids: list[int] = []


class MeOut(UserOut):
    permissions: list[str] = []


class UserCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=150)
    email: EmailStr
    password: str = Field(max_length=128)
    role: RoleName
    department_id: int | None = None
    job_title: str | None = Field(default=None, max_length=150)
    phone: str | None = Field(default=None, max_length=50)
    is_active: bool = True
    team_ids: list[int] = []
    skill_category_ids: list[int] = []

    _pw = field_validator("password")(_password_strength)


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    email: EmailStr | None = None
    role: RoleName | None = None
    department_id: int | None = None
    job_title: str | None = Field(default=None, max_length=150)
    phone: str | None = Field(default=None, max_length=50)
    is_active: bool | None = None
    is_available: bool | None = None
    password: str | None = Field(default=None, max_length=128)
    team_ids: list[int] | None = None
    skill_category_ids: list[int] | None = None

    @field_validator("password")
    @classmethod
    def _pw(cls, v):
        return _password_strength(v) if v else v


class ProfileUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    job_title: str | None = Field(default=None, max_length=150)
    phone: str | None = Field(default=None, max_length=50)
    is_available: bool | None = None


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(max_length=128)

    _pw = field_validator("new_password")(_password_strength)


TokenResponse.model_rebuild()
