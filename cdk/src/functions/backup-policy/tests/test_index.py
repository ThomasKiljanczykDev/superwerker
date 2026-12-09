import os
from unittest.mock import MagicMock, Mock, PropertyMock, patch
import pytest
from index import CREATE, handler




def test_enabled():
    assert True

class PolicyNotFoundException(Exception):
    pass


class ConcurrentModificationException(Exception):
    pass


def delete_event(policy_id):
    return {
        'RequestType': 'Delete',
        'LogicalResourceId': 'Policy',
        'PhysicalResourceId': policy_id,
        'ResourceProperties': {'Policy': '{}', 'Attach': 'true'},
    }


@patch('index.time.sleep')
@patch('index.o')
def test_delete_ignores_missing_policy(org, _sleep):
    org.exceptions.PolicyNotFoundException = PolicyNotFoundException
    org.exceptions.ConcurrentModificationException = ConcurrentModificationException
    org.list_roots.return_value = {'Roots': [{'Id': 'r-1'}]}
    org.list_policies_for_target.return_value = {'Policies': []}
    org.delete_policy.__name__ = 'delete_policy'
    org.delete_policy.side_effect = PolicyNotFoundException()

    response = handler(delete_event('p-95689vsfm1'), None)

    assert response == {'PhysicalResourceId': 'p-95689vsfm1'}
    org.delete_policy.assert_called_once_with(PolicyId='p-95689vsfm1')
