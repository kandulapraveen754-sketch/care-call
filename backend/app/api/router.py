from fastapi import APIRouter

from app.api.routes import auth, dispatch, health, incidents, operations

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(dispatch.router)
api_router.include_router(operations.router)
api_router.include_router(incidents.router)
