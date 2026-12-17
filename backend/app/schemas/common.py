from datetime import datetime
from typing import Generic, TypeVar

from pydantic import BaseModel, ConfigDict

T = TypeVar("T")


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
    pages: int


def make_page(items: list, total: int, page: int, page_size: int) -> dict:
    return {"items": items, "total": total, "page": page, "page_size": page_size,
            "pages": max(1, -(-total // page_size)) if page_size else 1}


class Message(BaseModel):
    message: str


class UserBrief(ORMModel):
    id: int
    full_name: str
    email: str
    job_title: str | None = None
    role_name: str | None = None


class TeamBrief(ORMModel):
    id: int
    name: str


class DepartmentOut(ORMModel):
    id: int
    name: str
    description: str | None = None


class SubcategoryOut(ORMModel):
    id: int
    name: str
    is_active: bool = True


class CategoryBrief(ORMModel):
    id: int
    name: str
    color: str | None = None
    icon: str | None = None


class Timestamped(ORMModel):
    created_at: datetime
