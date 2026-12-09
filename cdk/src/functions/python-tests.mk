default: test

.PHONY: test
test: export VIRTUAL_ENV=$(VENV)
# Some handlers create boto3 clients at import time, which needs a region even under mocks.
test: export AWS_DEFAULT_REGION ?= us-east-1
test: activate test-dependencies
	$(PYTHON) -m pytest ./tests

venv:
	echo $${SHELL}
	# python3 -m pip install -qqq virtualenv
	-[ ! -d venv ] && python3 -m venv venv > /dev/null

.PHONY: activate
activate: venv
	$(eval PYTHON=$(shell . venv/bin/activate; which python))
	$(eval VENV := $(shell . venv/bin/activate; echo $$VIRTUAL_ENV))

test-dependencies: activate
	$(PYTHON) -m pip install -qqq -r requirements_dev.txt

.PHONY: clean
clean:
	rm -rf venv

