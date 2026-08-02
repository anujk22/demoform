# Sample media

Place the final public-safe 1080p Ripple or Meridian recording at
`sample/recording.mp4`. That file is intentionally ignored by Git.

`generate_dev_fixture.sh` creates `dev-fixture.mp4`, a deterministic six-second
high-contrast test pattern with a development-only metadata marker. It exists only to unblock
upload, probing, frame sampling, and rendering tests. The seed builder must reject
it and any source whose fixture marker says `development_fixture=true`.

Run:

```sh
./sample/generate_dev_fixture.sh
```
