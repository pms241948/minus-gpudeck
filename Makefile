VERSION ?= 0.2.0
IMAGE   ?= minus-gpudeck:$(VERSION)
# Set to a mirror when Docker Hub is not reachable.
NODE_IMAGE ?= node:24-bookworm-slim

.PHONY: dev test image image-tar

dev: ## Run with simulated data at http://localhost:8080
	DATA_SOURCE=mock node --watch server/index.js

test:
	node --test

image:
	docker build --build-arg NODE_IMAGE=$(NODE_IMAGE) -t $(IMAGE) .

image-tar: image ## Image as a file, to carry into a network without a registry
	docker save $(IMAGE) | gzip > minus-gpudeck-$(VERSION).tar.gz
	@echo "Wrote minus-gpudeck-$(VERSION).tar.gz"
