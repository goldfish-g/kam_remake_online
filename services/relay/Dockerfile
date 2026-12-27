# The relay (README.md): tested, then alone in an image without anything else in it
FROM golang:1.25-alpine AS build
WORKDIR /relay
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN go vet ./... && go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags '-s -w' -o /kmr-relay .

FROM scratch
COPY --from=build /kmr-relay /kmr-relay
USER 65534:65534
EXPOSE 8080
ENTRYPOINT ["/kmr-relay"]
