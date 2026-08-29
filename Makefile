.PHONY: zip dev test clean

zip:
	zip -r function.zip handler.js worker.js package.json

dev:
	FREEBUFF_TOKEN=$${FREEBUFF_TOKEN} FREEBUFF_API_KEY=$${FREEBUFF_API_KEY:-test-key} node handler.js

test: 
	node --test test/*.test.js 2>/dev/null || node test_handler.js

clean:
	rm -f function.zip
	rm -rf node_modules
