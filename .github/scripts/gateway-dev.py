"""Dispatch a Gateway Dev release and wait for the matching Gitea run."""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

BASE = 'https://git.talesofai.com/api/v1/repos/talesofai/cohub-deploy/actions'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(path, payload=None):
    req = urllib.request.Request(BASE + path, headers={
        'Authorization': 'token ' + os.environ['GITEA_PAT'],
        'Content-Type': 'application/json',
    }, data=json.dumps(payload).encode() if payload else None)
    with urllib.request.build_opener(NoRedirect).open(req, timeout=15) as response:
        return json.load(response)


def main():
    if not os.environ.get('GITEA_PAT'):
        sys.exit('Missing GITEA_PAT for Gateway Dev')
    inputs = {'commit': os.environ['GITHUB_SHA'], 'digest': os.environ['IMAGE_DIGEST'],
              'build': os.environ['GITHUB_RUN_NUMBER'], 'mode': os.environ['RELEASE_MODE']}
    for key, pattern in [('commit', '[a-f0-9]{40}'), ('digest', 'sha256:[a-f0-9]{64}'),
                         ('build', '[1-9][0-9]{0,14}'), ('mode', 'check|deploy')]:
        if not re.fullmatch(pattern, inputs[key]):
            sys.exit(f'Invalid {key}')
    details = request('/workflows/gateway-dev.yml/dispatches?return_run_details=true',
                      {'ref': 'main', 'inputs': inputs})
    run = int(details['workflow_run_id'])
    url = f'https://git.talesofai.com/talesofai/cohub-deploy/actions/runs/{run}'
    print(f'Gitea: {url}', flush=True)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            print(f'[Gateway Dev {inputs["mode"]} · run {run}]({url})', file=summary)
    deadline = time.monotonic() + 660
    while time.monotonic() < deadline:
        try:
            state = request(f'/runs/{run}')
        except urllib.error.HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504):
                raise
        except (urllib.error.URLError, TimeoutError):
            pass
        else:
            if state['id'] != run:
                sys.exit('Unexpected Gitea run ID')
            if state['status'] == 'completed':
                if state['conclusion'] != 'success':
                    sys.exit(f'Gitea run {run}: {state["conclusion"]}')
                print(f'Gitea run {run} succeeded')
                return
        time.sleep(5)
    sys.exit(f'Gitea run {run} did not finish in 11 minutes; check it before retrying')


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403, 404):
            sys.exit(f'Gitea HTTP {exc.code}: check GITEA_PAT access to cohub-deploy Actions and gateway-dev.yml')
        sys.exit(f'Gitea HTTP {exc.code} on {exc.url.split("?")[0]}')
