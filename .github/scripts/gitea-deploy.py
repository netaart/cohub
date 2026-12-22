"""Dispatch a Cohub deployment and wait for the matching Gitea run."""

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
        sys.exit('Missing GITEA_PAT for cohub-deploy')
    inputs = {
        'service': os.environ['SERVICE'], 'target': os.environ['TARGET'],
        'mode': os.environ['RELEASE_MODE'], 'build': os.environ['GITHUB_RUN_NUMBER'],
        'commit': os.getenv('SOURCE_COMMIT') or os.environ['GITHUB_SHA'],
        'digest': os.getenv('IMAGE_DIGEST', ''), 'tag': os.getenv('SANDBOX_TAG', ''),
        'pr': os.getenv('PREVIEW_PR', ''), 'apps': os.getenv('PREVIEW_APPS', ''),
    }
    if inputs['service'] == 'preview':
        if inputs['target'] != 'dev':
            sys.exit('Preview is Dev only')
        if inputs['mode'] != 'preflight' and not re.fullmatch('[1-9][0-9]{0,8}', inputs['pr']):
            sys.exit('Preview requires a PR number')
    elif not re.fullmatch(r'refs/heads/main|refs/tags/v[0-9]+\.[0-9]+\.[0-9]+', os.environ['GITHUB_REF']):
        sys.exit('Deploy from main or a stable release tag')
    if inputs['mode'] != 'preflight' and inputs['service'] in ('gateway', 'worker', 'api', 'agent'):
        if not re.fullmatch('sha256:[a-f0-9]{64}', inputs['digest']):
            sys.exit('Buildx did not provide a valid digest')
    details = request('/workflows/deploy.yml/dispatches?return_run_details=true',
                      {'ref': 'main', 'inputs': inputs})
    run = int(details['workflow_run_id'])
    url = f'https://git.talesofai.com/talesofai/cohub-deploy/actions/runs/{run}'
    print(f'Gitea: {url}', flush=True)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            print(f'[{inputs["service"]} {inputs["target"]} {inputs["mode"]} · run {run}]({url})', file=summary)
    deadline = time.monotonic() + 32 * 60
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
    sys.exit(f'Gitea run {run} did not finish in 32 minutes; check it before retrying')


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403, 404):
            sys.exit(f'Gitea HTTP {exc.code}: check GITEA_PAT access to cohub-deploy Actions and deploy.yml')
        sys.exit(f'Gitea HTTP {exc.code} on {exc.url.split("?")[0]}')
