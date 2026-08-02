from __future__ import annotations


class DemoformError(Exception):
    """Base application error safe to translate to an API response."""


class NotFoundError(DemoformError):
    pass


class ConflictError(DemoformError):
    pass


class ValidationError(DemoformError):
    pass


class StorageError(DemoformError):
    pass


class SpendGuardError(DemoformError):
    pass


class ProviderUnavailableError(DemoformError):
    pass


class MediaError(DemoformError):
    pass
