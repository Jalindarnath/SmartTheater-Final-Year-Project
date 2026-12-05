"""Pagination helper for SQLAlchemy list endpoints."""

from fastapi import Response
from sqlalchemy.orm import Query


def paginate_query(
    query: Query,
    page: int = 1,
    page_size: int = 20,
    response: Response | None = None,
) -> list:
    """Apply offset/limit pagination and attach X-Total-Count headers."""
    total = query.count()
    offset = (page - 1) * page_size
    items = query.offset(offset).limit(page_size).all()
    if response is not None:
        response.headers["X-Total-Count"] = str(total)
        response.headers["X-Page"] = str(page)
        response.headers["X-Page-Size"] = str(page_size)
    return items

