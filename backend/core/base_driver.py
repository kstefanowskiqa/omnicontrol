from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass
from typing import AsyncIterator, Literal

Platform = Literal["ios", "android"]
DeviceState = Literal["untrusted", "locked", "needs_agent", "ready"]
TunnelBackend = Literal["iproxy", "python"]


@dataclass
class DeviceInfo:
    id: str
    name: str
    platform: Platform
    model: str
    os_version: str
    battery: int | None
    state: DeviceState
    connection: Literal["usb", "wifi"] = "usb"
    screen_width: int = 390
    screen_height: int = 844
    stream_url: str | None = None
    tunnel_backend: TunnelBackend = "python"
    stream_fps: int = 45
    stream_scale: int = 50
    stream_quality: int = 30

    def to_dict(self) -> dict:
        return asdict(self)


class BaseDeviceDriver(ABC):
    """Wspólny kontrakt dla sterowników iOS oraz przyszłych sterowników Android/Samsung."""

    @abstractmethod
    async def connect(self) -> DeviceInfo:
        ...

    @abstractmethod
    async def disconnect(self) -> None:
        ...

    @abstractmethod
    async def tap(self, x: int, y: int, hold_ms: int = 40) -> None:
        ...

    @abstractmethod
    async def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 240) -> None:
        ...

    @abstractmethod
    async def press_button(self, button: str) -> None:
        ...

    @abstractmethod
    async def type_text(self, text: str) -> None:
        ...

    @abstractmethod
    async def screenshot(self) -> bytes:
        ...

    @abstractmethod
    async def update_stream_settings(
        self, fps: int, scale: int, quality: int, persist: bool = True
    ) -> DeviceInfo:
        ...

    @abstractmethod
    async def stream_mjpeg(self) -> tuple[str, AsyncIterator[bytes]]:
        ...